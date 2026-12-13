import { randomBytes } from 'node:crypto';
import { canSend, mailboxAliases } from '../store/accounts.ts';
import { SendPending, finishAction, insertPendingAction, sendAttempt } from '../store/actions.ts';
import { preferences } from '../store/preferences.ts';
import { recordSent } from '../store/sent.ts';
import type { Sql } from '../store/sql.ts';
import { Refusal } from '../refusal.ts';
import { reportError } from '../telemetry.ts';
import type { Mailbox } from './mailbox.ts';
import { PLAIN_ADDRESS } from '../triage/rule.ts';

interface Party {
  address: string;
  name?: string;
}

/** A file to go with it, whole. */
export interface Attached {
  name: string;
  type: string;
  data: Buffer;
}

/** What the person wrote: plain text. `inReplyTo` and `references` are Message-IDs, for a reply. */
export interface Outgoing {
  from: Party;
  to: Party[];
  cc: Party[];
  /** Gmail sends to them and takes the header off what everyone receives, keeping it on the Sent copy. */
  bcc: Party[];
  subject: string;
  text: string;
  /** The same as HTML, sent beside the text: only what Mild forwards, never what a person writes. */
  html?: string;
  inReplyTo?: string;
  references?: string[];
}

const MESSAGE_ID = /^<[\x21-\x3b\x3d\x3f-\x7e]+@[\x21-\x3b\x3d\x3f-\x7e]+>$/;
const PRINTABLE = /^[\x20-\x7e]*$/;
/** A header line may be 998 characters; a longer subject goes as encoded words, a line each. */
const LONGEST = 900;
/** Base64 of 45 bytes is 60 characters: with `=?UTF-8?B?` and `?=` an encoded word stays under RFC 2047's 75. */
const WORD_BYTES = 45;

/** CR and LF end a header; any other control character has no business in one either. */
function headerText(value: string, what: string): string {
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) throw new Refusal(`The ${what} cannot hold a line break or a control character.`);
  }
  return value;
}

function address(value: string): string {
  if (!PLAIN_ADDRESS.test(value)) throw new Refusal(`${JSON.stringify(value)} is not an address Mild can send to.`);
  return value;
}

function messageId(value: string): string {
  if (!MESSAGE_ID.test(value)) throw new Refusal('A reply names the message it answers by a Message-ID that is not one.');
  return value;
}

/** RFC 2047 encoded words, split on whole characters, folded one to a line. */
function encoded(value: string): string {
  const words: string[] = [];
  let word = '';
  for (const char of value) {
    if (Buffer.byteLength(word + char) > WORD_BYTES) {
      words.push(word);
      word = '';
    }
    word += char;
  }
  words.push(word);
  return words.map((w) => `=?UTF-8?B?${Buffer.from(w).toString('base64')}?=`).join('\r\n ');
}

const phrase = (value: string) => (PRINTABLE.test(value) ? `"${value.replaceAll(/["\\]/g, '\\$&')}"` : encoded(value));

const party = ({ name, address: value }: Party) => (name ? `${phrase(headerText(name, 'name'))} <${address(value)}>` : address(value));

/** RFC 5322's date, in UTC. */
const dated = (at: number) => new Date(at).toUTCString().replace('GMT', '+0000');

/**
 * The message as RFC 2822 text: plain text in UTF-8 and the files after it, every address checked and every header value refused if it could break
 * a line, names and a subject outside ASCII encoded (RFC 2047). `id` is its Message-ID, made by the page once for the press of Send.
 * A `draft`, for Gmail's Drafts, may be to nobody yet.
 */
export function buildMessage(mail: Outgoing, id: string, at: number, attached: readonly Attached[] = [], draft = false): string {
  if (!draft && mail.to.length + mail.cc.length + mail.bcc.length === 0) throw new Refusal('Say who the mail is to.');
  const subject = headerText(mail.subject, 'subject');
  const headers = [
    `From: ${party(mail.from)}`,
    ...(mail.to.length > 0 ? [`To: ${mail.to.map(party).join(',\r\n ')}`] : []),
    ...(mail.cc.length > 0 ? [`Cc: ${mail.cc.map(party).join(',\r\n ')}`] : []),
    ...(mail.bcc.length > 0 ? [`Bcc: ${mail.bcc.map(party).join(',\r\n ')}`] : []),
    `Subject: ${PRINTABLE.test(subject) && subject.length <= LONGEST ? subject : encoded(subject)}`,
    `Date: ${dated(at)}`,
    `Message-ID: ${messageId(id)}`,
    ...(mail.inReplyTo ? [`In-Reply-To: ${messageId(mail.inReplyTo)}`] : []),
    ...(mail.references?.length ? [`References: ${mail.references.map(messageId).join('\r\n ')}`] : []),
    'MIME-Version: 1.0',
  ];
  const plainText = leaf(['Content-Type: text/plain; charset=UTF-8'], Buffer.from(mail.text.replaceAll(/\r\n?/g, '\n').replaceAll('\n', '\r\n')));
  const text = mail.html === undefined ? plainText : alternative(plainText, leaf(['Content-Type: text/html; charset=UTF-8'], Buffer.from(mail.html)));
  if (attached.length === 0) return `${headers.join('\r\n')}\r\n${text}`;
  const boundary = `mild-${randomBytes(12).toString('hex')}`;
  const parts = [text, ...attached.map((file) => leaf(fileHeaders(file), file.data))];
  return `${headers.join('\r\n')}\r\nContent-Type: multipart/mixed; boundary="${boundary}"\r\n\r\n${parts.map((p) => `--${boundary}\r\n${p}`).join('')}--${boundary}--\r\n`;
}

/** Text and HTML of the same message, for the reader to show one: the last it can, by RFC 2046. */
function alternative(text: string, html: string): string {
  const boundary = `mild-alt-${randomBytes(12).toString('hex')}`;
  return `Content-Type: multipart/alternative; boundary="${boundary}"\r\n\r\n--${boundary}\r\n${text}--${boundary}\r\n${html}--${boundary}--\r\n`;
}

/** A part's headers and its bytes as base64, in lines of 76. */
const leaf = (head: string[], data: Buffer) =>
  `${[...head, 'Content-Transfer-Encoding: base64'].join('\r\n')}\r\n\r\n${data.toString('base64').replaceAll(/.{1,76}/g, '$&\r\n')}`;

/** A media type as RFC 2045 writes one; anything else goes as plain bytes. */
const MEDIA_TYPE = /^[A-Za-z0-9!#$&^_.+-]+\/[A-Za-z0-9!#$&^_.+-]+$/;

/**
 * A file's headers: its type, and its name twice, as a quoted ASCII stand-in for any reader and in RFC 2231's encoding,
 * which keeps every character, for those that read it.
 */
function fileHeaders(file: Attached): string[] {
  const name = headerText(file.name, 'file name');
  const ascii = name.replaceAll(/[^\x20-\x7e]/g, '_').replaceAll(/["\\]/g, '\\$&');
  const encoded = encodeURIComponent(name).replaceAll(/['()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
  const type = MEDIA_TYPE.test(file.type) ? file.type : 'application/octet-stream';
  return [`Content-Type: ${type}; name="${ascii}"`, `Content-Disposition: attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`];
}

/**
 * How long a try whose answer never came is left before Gmail's search is trusted to say it did not go: the search can lag
 * a send by seconds, and a request still running has not answered yet. Sending again sooner could send it twice.
 */
export const SETTLE_MS = 2 * 60_000;

/** A party as the record keeps it, for `envelopeOf` to read back: the name quoted, without the quotes and backslashes it cannot hold. */
const recorded = ({ name, address: value }: Party) => (name ? `"${name.replaceAll(/["\\]/g, '')}" <${value}>` : value);

/** The headers the record keeps of mail sent, as `messages.headers` keeps a synced message's: names lowercased. */
function sentHeaders(mail: Outgoing, id: string, at: number): Record<string, string> {
  return {
    from: recorded(mail.from),
    ...(mail.to.length > 0 ? { to: mail.to.map(recorded).join(', ') } : {}),
    ...(mail.cc.length > 0 ? { cc: mail.cc.map(recorded).join(', ') } : {}),
    ...(mail.bcc.length > 0 ? { bcc: mail.bcc.map(recorded).join(', ') } : {}),
    subject: mail.subject,
    date: dated(at),
    'message-id': id,
    ...(mail.inReplyTo ? { 'in-reply-to': mail.inReplyTo } : {}),
    ...(mail.references?.length ? { references: mail.references.join(' ') } : {}),
  };
}

type SendDeps = {
  db: Sql;
  mailbox: Mailbox;
  now?: () => number;
  /** Recheck a scheduled draft or forwarding rule in the transaction that claims the send, after fetching files. */
  check?: (tx: Sql) => Promise<void>;
};

/** A copy of a message a rule forwards (src/work/forward.ts): recorded as a `forward` of that message, for the decision that said to. */
interface Forwarding {
  messageId: string;
  decisionId: number;
}

/**
 * Send what the person wrote, as them, and return Gmail's id for it and its conversation. Only for someone with Inbox on,
 * from a mailbox Google let Mild send from, as one of that mailbox's own addresses. Written to the audit log before the call
 * and settled from Gmail's answer. A try before this one whose answer never came is looked for by `id`, its Message-ID, so
 * mail that went is not sent twice. What went is kept in the record (`recordSent`), by whichever try finds it went.
 */
export async function sendMail(
  deps: SendDeps,
  sending: { accountId: string; id: string; threadId?: string; mail: Outgoing; attach?: () => Promise<Attached[]>; byRule?: Forwarding },
): Promise<{ id: string; threadId: string }> {
  const { db, mailbox } = deps;
  const now = deps.now ?? Date.now;
  const { accountId, id, mail } = sending;
  const allowed = async (source: Sql) => {
    const { active, mail } = await preferences(source);
    if (!mail) throw new Refusal('Turn Inbox on to send mail from Mild.');
    if (sending.byRule && !active) throw new Refusal('Forwarding needs Mild on.');
    if (!(await canSend(source, accountId))) throw new Refusal(`Google has not let Mild send from ${accountId}.`);
  };
  await allowed(db);
  const own = [accountId, ...(await mailboxAliases(db, accountId))];
  if (!own.includes(mail.from.address.toLowerCase())) throw new Refusal(`${mail.from.address} is not an address of ${accountId}.`);
  const at = now();
  // Checked before anything else is: what is wrong with the mail is said whether or not an earlier try went.
  buildMessage(mail, id, at);
  // It went: a record that could not be written is not a failure the person should answer by sending again. Sync records it.
  let attached: Attached[] = [];
  const keep = async (sent: { id: string; threadId: string; labelIds: readonly string[] }) => {
    await recordSent(db, accountId, { ...sent, headers: sentHeaders(mail, id, at), text: mail.text, hasAttachments: attached.length > 0, at }).catch(
      reportError,
    );
    return { id: sent.id, threadId: sent.threadId };
  };

  const type = sending.byRule ? 'forward' : 'send';
  // A try Gmail took whose answer never reached the page: the press is answered with what went, never sent again.
  const earlier = await sendAttempt(db, accountId, id);
  if (earlier) {
    const found = await mailbox.findByMessageId(id);
    if (earlier.status === 'done') {
      if (!found) throw new Refusal('This mail has gone already.');
    } else {
      if (!found && (earlier.status === 'pending' || at - earlier.at < SETTLE_MS)) throw new SendPending();
      await finishAction(db, earlier.id, found ? 'done' : 'failed', null, found ? null : 'not in Gmail', now());
    }
    if (found) return await keep({ ...found, labelIds: ['SENT'] });
  }
  // Only for mail that is about to go: a try that went has nothing more to fetch, and its uploads may be gone.
  attached = (await sending.attach?.()) ?? [];
  const raw = buildMessage(mail, id, at, attached);
  const claim = async (tx: Sql) => {
    await deps.check?.(tx);
    if (sending.attach) await allowed(tx);
    return insertPendingAction(
      tx,
      {
        accountId,
        messageId: sending.byRule?.messageId ?? null,
        type,
        ...(sending.byRule ? { decisionId: sending.byRule.decisionId } : {}),
        payload: {
          add: [],
          remove: [],
          send: {
            messageId: id,
            to: mail.to.map((p) => p.address),
            cc: mail.cc.map((p) => p.address),
            bcc: mail.bcc.map((p) => p.address),
            subject: mail.subject,
          },
        },
        originalLabels: [],
      },
      now(),
    );
  };
  const actionId = await (deps.check ? db.transaction(claim) : claim(db));
  let sent;
  try {
    sent = await mailbox.send({ raw, ...(sending.threadId ? { threadId: sending.threadId } : {}) });
  } catch (error) {
    // It may have gone with its answer lost; the next try looks for it before sending again.
    await finishAction(db, actionId, 'unknown', null, error instanceof Error ? error.message : String(error), now());
    throw error;
  }
  await finishAction(db, actionId, 'done', sent.labelIds, null, now());
  return await keep(sent);
}
