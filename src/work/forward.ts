import { createHash } from 'node:crypto';
import type { GmailApi } from '../gmail/api.ts';
import type { Mailbox } from '../actions/mailbox.ts';
import { type Outgoing, sendMail } from '../actions/send.ts';
import { Refusal } from '../refusal.ts';
import { stillForwarding } from '../store/decisions.ts';
import { SendPending, finishAction, insertPendingAction } from '../store/actions.ts';
import { heldText } from '../store/kept.ts';
import { hasSecurityKey } from '../store/security-keys.ts';
import type { Sql } from '../store/sql.ts';
import { passedDmarc } from '../triage/features.ts';
import { forwardRefusal } from '../triage/rule.ts';
import { listRules } from '../store/rules.ts';
import type { MessageFacts } from '../triage/types.ts';
import { attachmentsOf, forwardedFiles } from './attachments.ts';

type Reader = Pick<GmailApi, 'getContent' | 'getAttachment'>;

const party = (a: { address: string; name?: string }) => (a.name ? `${a.name} <${a.address}>` : a.address);
const escaped = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');

/** The lines Gmail puts above a message it forwards. */
function forwardedHead(facts: MessageFacts): string[] {
  return [
    '---------- Forwarded message ---------',
    `From: ${party(facts.from)}`,
    `Date: ${new Date(facts.receivedAt).toUTCString()}`,
    `Subject: ${facts.subject}`,
    ...(facts.to.length > 0 ? [`To: ${facts.to.map(party).join(', ')}`] : []),
  ];
}

/** "Fwd: " once. */
const forwarding = (subject: string) => (/^fwd?:/i.test(subject.trim()) ? subject.trim() : `Fwd: ${subject.trim()}`);

/**
 * One Message-ID for each message forwarded to each address, so a pass that runs again finds what went and never sends
 * it twice (`sendMail`).
 */
const forwardId = (accountId: string, messageId: string, to: string) =>
  `<mild-forward-${createHash('sha256').update(`${accountId} ${messageId} ${to}`).digest('hex').slice(0, 32)}@${accountId.split('@')[1]}>`;

/**
 * Send a copy of new mail a rule decided to the address the rule names, if it names one, as Gmail's Forward would: the message's text
 * and HTML under who sent it, with its files. Only while Mild is on, for someone with a security key, from a mailbox
 * that may send with Inbox on (whose copy holds the text), and only for mail that passed DMARC, so a forged receipt
 * cannot send itself anywhere. What it would not send is recorded as a failed `forward`, with why.
 */
export async function forwardByRule(
  deps: { db: Sql; api: Reader; mailbox: Mailbox; now: () => number },
  facts: MessageFacts,
  ruleId: string,
  decisionId: number,
): Promise<'done' | 'failed' | null> {
  const { db, now } = deps;
  const { accountId, messageId } = facts;
  const [rule] = await listRules(db, ruleId);
  if (!rule?.forward) return null;
  if (!(await stillForwarding(db, decisionId, ruleId, rule.revision))) return null;
  const to = rule.forward;
  const refuse = async (why: string) => {
    const id = await insertPendingAction(
      db,
      {
        accountId,
        messageId,
        type: 'forward',
        decisionId,
        payload: { add: [], remove: [], send: { messageId: '', to: [to], cc: [], subject: facts.subject } },
        originalLabels: [],
      },
      now(),
    );
    await finishAction(db, id, 'failed', null, why, now());
    return 'failed' as const;
  };
  const refused = forwardRefusal({ ...rule, forward: to });
  if (refused) return await refuse(refused);
  const check = async (tx: Sql) => {
    if (!(await hasSecurityKey(tx))) throw new Refusal('Nothing is forwarded without a security key.');
    if (!(await stillForwarding(tx, decisionId, ruleId, rule.revision))) throw new Refusal('The forwarding rule or decision changed.');
  };
  if (!passedDmarc(facts.headers)) return await refuse('It did not pass DMARC, so who sent it is not known.');
  const held = await heldText(db, accountId, messageId);
  if (!held) return await refuse('Mild holds no text of it: forwarding needs Inbox on.');
  const head = forwardedHead(facts);
  const mail: Outgoing = {
    from: { address: accountId },
    to: [{ address: to }],
    cc: [],
    bcc: [],
    subject: forwarding(facts.subject),
    text: `${head.join('\n')}\n\n${held.text}`,
    ...(held.html ? { html: `<div>${head.map(escaped).join('<br>')}</div><br>${held.html}` } : {}),
  };
  const attach = async () => {
    const parts = (await attachmentsOf(db, deps.api, accountId, messageId)).filter((a) => !a.cid).map((a) => a.part);
    return parts.length > 0 ? await forwardedFiles(db, deps.api, accountId, messageId, parts) : [];
  };
  try {
    await sendMail(
      { db, mailbox: deps.mailbox, now, check },
      { accountId, id: forwardId(accountId, messageId, to), mail, attach, byRule: { messageId, decisionId } },
    );
    return 'done';
  } catch (error) {
    if (error instanceof SendPending) throw error;
    if (error instanceof Refusal) return await refuse(error.message);
    throw error;
  }
}
