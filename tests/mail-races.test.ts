import { expect, it } from 'vitest';
import { DRAFT_QUIET_MS, pushDrafts } from '../src/actions/drafts.ts';
import { sendMail } from '../src/actions/send.ts';
import { plain } from '../src/plain.ts';
import { applyFeedback } from '../src/learn/feedback.ts';
import { setCanSend } from '../src/store/accounts.ts';
import { currentDecision } from '../src/store/decisions.ts';
import { saveDraft, listDrafts } from '../src/store/drafts.ts';
import { startInboxRuns, goingInboxRuns } from '../src/store/inbox-runs.ts';
import { recordKept, keepText } from '../src/store/kept.ts';
import { recordSync } from '../src/store/messages.ts';
import { setMail, setActive } from '../src/store/preferences.ts';
import { addRule, editRule } from '../src/store/rules.ts';
import { keepSecurityKey } from '../src/store/security-keys.ts';
import { DAY_MS } from '../src/time.ts';
import { LEAVE_IN_INBOX } from '../src/triage/types.ts';
import { sendScheduled } from '../src/work/drafts.ts';
import { deciding } from '../src/work/pass.ts';
import { runWork } from '../src/work/run.ts';
import { triageAccount } from '../src/work/triage.ts';
import { connectGmail, fakeGoogle, firstAccount, onePerson } from './fixtures.ts';
import { ACCOUNT, facts, runOptions, testModel } from './helpers.ts';

const fake = fakeGoogle();
const now = () => Date.UTC(2026, 10, 10);
const recipient = 'receipts@example.org';
const mail = { from: { address: ACCOUNT }, to: [{ address: recipient }], cc: [], bcc: [], subject: 'Plans', text: 'Lunch' };

async function ready() {
  const { store, db } = await onePerson(ACCOUNT);
  const conn = connectGmail(fake.google, ACCOUNT, { send: true });
  await setMail(db, true, { now: now() });
  await setActive(db, true);
  await setCanSend(db, ACCOUNT, true);
  return { store, db, conn };
}

async function incoming(when: 'old' | 'new' = 'new') {
  const { db, store, conn } = await ready();
  await keepSecurityKey(db, { id: 'k', publicKey: 'test', counter: 0, transports: [], rpId: 'localhost', added: 1, used: 1 });
  const model = testModel(async () => ({ label: 'transactional', confidence: 0.1, reason: 'Maybe' }));
  const options = runOptions({ connect: async () => conn, now, model: async () => model });
  const account = await firstAccount(db);
  const auth = 'mx.google.com; dmarc=pass';
  const letter = facts({ messageId: 'm1', receivedAt: when === 'old' ? now() - 60 * DAY_MS : now(), headers: { 'authentication-results': auth } });
  const text = { text: 'Receipt', html: null, attachments: [], read: { hasAttachments: false, words: 1 } };
  conn.gmail.deliver(
    {
      id: letter.messageId,
      threadId: letter.threadId,
      from: letter.from.address,
      subject: letter.subject,
      at: letter.receivedAt,
      text: text.text,
      labelIds: letter.labelIds,
      headers: { 'Authentication-Results': auth },
    },
    { quietly: true },
  );
  if (when === 'old') await recordKept(db, ACCOUNT, { facts: letter, text }, now() - 2000);
  else {
    await recordSync(db, ACCOUNT, [letter], '2', now());
    await keepText(db, ACCOUNT, letter.messageId, text, now());
  }
  const rule = { match: { from: [letter.from.address] }, disposition: 'archive' as const, forward: recipient };
  const pass = (judge = model) => triageAccount({ ...deciding(db, options, conn, true, Infinity), model: judge }, account);
  return { store, db, conn, options, account, letter, rule, pass };
}

it('holds a message for review when the label that would forward it has confidence 0.1', async () => {
  const { db, conn, letter, rule, pass } = await incoming();
  await addRule(db, { ...rule, whenLabel: 'transactional' }, 'user', now() - 1);
  await pass();
  expect.soft(conn.gmail.sent()).toHaveLength(0);
  expect.soft(conn.gmail.labelsOf(letter.messageId)).toContain('INBOX');
  expect((await currentDecision(db, ACCOUNT, letter.messageId))?.decision).toMatchObject({ confidence: 0.1, disposition: 'review' });
});

it('a low-confidence answer cannot satisfy a rule written in words', async () => {
  const { db, conn, letter, rule, pass } = await incoming();
  await addRule(db, { match: rule.match, labelId: 'transactional', when: 'a receipt', disposition: 'archive' }, 'user', now() - 1);
  await pass();
  expect(conn.gmail.labelsOf(letter.messageId)).toContain('INBOX');
  expect((await currentDecision(db, ACCOUNT, letter.messageId))?.decision).toMatchObject({ confidence: 0.1, disposition: 'review' });
});

it('going through the inbox never forwards older mail under a new rule', async () => {
  const { store, db, conn, options, account, rule } = await incoming('old');
  await addRule(db, rule, 'user', now() - 1000);
  await startInboxRuns(db, [ACCOUNT], { acts: true, most: 300, now: now() - 100 });
  const run = (await goingInboxRuns(db))[0]!.id;
  await runWork(store, { kind: 'inbox', person: db.person!, mailbox: account.number, run }, options, Infinity);
  expect(await goingInboxRuns(db)).toEqual([]);
  expect(conn.gmail.sent()).toHaveLength(0);
});

it.each([true, false])('an archive cannot pick up a changed recipient (already forwarding: %s)', async (forwarded) => {
  const { db, conn, rule, pass } = await incoming();
  const ruleId = await addRule(db, forwarded ? rule : { match: rule.match, disposition: 'archive' }, 'user', now() - 1);
  conn.gmail.whileAsked('users.messages.modify', async () => {
    await editRule(db, ruleId, { from: ['other@example.com'] }, { disposition: 'archive', forward: 'different@example.org' }, now());
  });
  await pass();
  expect(conn.gmail.asked('users.messages.modify')).toHaveLength(1);
  expect(conn.gmail.sent()).toHaveLength(0);
});

it('a user answer given during a model call still wins after it returns', async () => {
  const { db, conn, letter, pass } = await incoming();
  await pass(
    testModel(async () => {
      await applyFeedback(db, { accountId: ACCOUNT, messageId: letter.messageId, sender: letter.from.address, label: LEAVE_IN_INBOX, carryOut: true }, now());
      return { label: 'newsletter', confidence: 0.99, reason: 'news' };
    }),
  );
  expect.soft(conn.gmail.labelsOf(letter.messageId)).toContain('INBOX');
  expect((await currentDecision(db, ACCOUNT, letter.messageId))?.decision.labelId).toBe(LEAVE_IN_INBOX);
});

it('two concurrent submissions of the same Message-ID reach Gmail only once', async () => {
  const { conn, db } = await ready();
  const send = () => sendMail({ db, mailbox: conn.mailbox, now }, { accountId: ACCOUNT, id: '<same@example.org>', mail });
  const results = await Promise.allSettled([send(), send()]);
  expect(results.some((r) => r.status === 'fulfilled')).toBe(true);
  expect(conn.gmail.asked('users.messages.send')).toHaveLength(1);
});

it.each([
  { during: 'users.drafts.get', sent: 0 },
  { during: 'users.messages.send', sent: 1 },
] as const)('an edit during $during survives and only an already submitted send can go', async ({ during, sent }) => {
  const { db, conn } = await ready();
  const writing = {
    ...mail,
    from: ACCOUNT,
    of: { kind: 'new' as const },
    showCc: false,
    showBcc: false,
    files: [],
    dropped: [],
    id: '<d1@example.org>',
    at: now() - DRAFT_QUIET_MS,
  };
  const draft = { id: 'd1', accountId: ACCOUNT, writing };
  await saveDraft(db, { ...draft, sendAt: now() }, writing.at);
  expect(await pushDrafts(db, conn.mailbox, ACCOUNT, now())).toBe(1);
  conn.gmail.whileAsked(during, async () => {
    await saveDraft(db, { ...draft, writing: { ...writing, id: null, text: 'Updated', at: now() } }, now());
    expect(await listDrafts(db, [ACCOUNT])).toMatchObject([{ sendAt: null }]);
  });
  await sendScheduled(db, conn, ACCOUNT, now());
  expect(conn.gmail.sent()).toHaveLength(sent);
  const drafts = await listDrafts(db, [ACCOUNT]);
  expect(drafts).toMatchObject([{ id: 'd1', sendAt: null, sendError: null }]);
  expect(plain(drafts[0]!.writing).text).toBe('Updated');
});

it('a successful retry of the archive still carries out the original forward once', async () => {
  const { db, conn, letter, rule, pass } = await incoming();
  await addRule(db, rule, 'user', now() - 1);
  conn.gmail.fail('users.messages.modify', 'network');
  await pass();
  await pass();
  expect(conn.gmail.labelsOf(letter.messageId)).not.toContain('INBOX');
  expect(conn.gmail.sent().map((m) => m.header('to'))).toEqual([recipient]);
});

it('recovers a lost forward response without sending a second copy', async () => {
  const { db, conn, letter, rule, pass } = await incoming();
  await addRule(db, rule, 'user', now() - 1);
  conn.gmail.fail('users.messages.send', 'lost');
  expect((await pass()).retrying).toBe(1);
  expect((await currentDecision(db, ACCOUNT, letter.messageId))?.outcome).toBeNull();
  await pass();
  expect((await currentDecision(db, ACCOUNT, letter.messageId))?.outcome).toBe('done');
  expect(conn.gmail.asked('users.messages.send')).toHaveLength(1);
});

it('turning Mild off while an archive is pending prevents a subsequent forward', async () => {
  const { db, conn, rule, pass } = await incoming();
  await addRule(db, rule, 'user', now() - 1);
  conn.gmail.whileAsked('users.messages.modify', () => setActive(db, false));
  await pass();
  expect(conn.gmail.asked('users.messages.modify')).toHaveLength(1);
  expect(conn.gmail.sent()).toHaveLength(0);
});
