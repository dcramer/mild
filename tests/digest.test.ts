import { beforeEach, describe, expect, it } from 'vitest';
import { finishAction, insertPendingAction, setActionStatus } from '../src/store/actions.ts';
import { recordSync } from '../src/store/messages.ts';
import { recordDecision, settleDecision } from '../src/store/decisions.ts';
import { updateLabel } from '../src/store/labels.ts';
import { setActive } from '../src/store/preferences.ts';
import { addRule, listRules, removeRule } from '../src/store/rules.ts';
import type { Sql } from '../src/store/sql.ts';
import type { Store } from '../src/store/store.ts';
import type { Doubter } from '../src/prompts/digest.ts';
import { type Work, dueWork, runOnce, runWork } from '../src/work/run.ts';
import { syncAccount, syncWants } from '../src/work/sync.ts';
import { setMail } from '../src/store/preferences.ts';
import { digestItems, digestShown } from '../src/store/digests.ts';
import { placing } from '../src/store/doubts.ts';
import { digestName, exampleKeysOf, sealJson, sealPart } from '../src/store/content.ts';
import { examples, feedback, mailBodies } from '../src/store/query.ts';
import { plain } from '../src/plain.ts';
import { connectGmail, fakeGoogle, onePerson, raw } from './fixtures.ts';
import { ACCOUNT, UNSURE, email, facts, HOUR, runOptions } from './helpers.ts';

const WORK = 'work@example.com';
/** 07:00 UTC, the default digest hour with no zone said. */
const SEVEN = Date.UTC(2026, 10, 18, 7);
const DIGEST: Work = { kind: 'digest', person: 1 };

const fake = fakeGoogle();

let store: Store;
let db: Sql;
let clock: number;
let logs: string[];
let asked: number;
let doubt: Doubter;

const boxOf = (account = ACCOUNT) => fake.google.mailbox(account);

const options = () =>
  runOptions({
    connect: (_db, account) => connectGmail(fake.google, account.id),
    model: async () => ({
      judge: async () => UNSURE,
      doubt: async (input) => {
        asked++;
        return await doubt(input);
      },
      model: 'test/model',
    }),
    log: (line) => logs.push(line),
    now: () => clock,
  });

/** New mail from the build server arriving in `account`, and a pass over it. */
async function arrive(account: string, ...mail: [id: string, subject: string][]) {
  for (const [id, subject] of mail) boxOf(account).deliver({ id, from: 'Builds <builds@ci.example.org>', to: account, subject, at: clock });
  await runOnce(db, options());
}

const digestsDue = async () => (await dueWork(store, options())).filter((w) => w.kind === 'digest');

/** The digests Mild put into a mailbox, oldest first. */
const digests = (account = ACCOUNT) =>
  boxOf(account)
    .all()
    .filter((m) => m.header('From') === `Mild <${account}>`)
    .toReversed();

/** The digests put into a mailbox, read as Gmail would show them. */
function delivered(account = ACCOUNT): { subject: string; text: string }[] {
  const decode = (b64: string) => new TextDecoder().decode(Uint8Array.from(atob(b64.replace(/\r\n/g, '')), (c) => c.charCodeAt(0)));
  return digests(account).map((m) => ({
    subject: m.header('Subject'),
    text: decode(m.raw.split('Content-Transfer-Encoding: base64\r\n\r\n')[1]!.split('\r\n--')[0]!),
  }));
}

/** Where the mailbox's history is now. */

beforeEach(async () => {
  ({ store, db } = await onePerson(ACCOUNT, WORK));
  clock = SEVEN - 4 * HOUR;
  for (const account of [ACCOUNT, WORK]) {
    boxOf(account).now = () => clock;
    await recordSync(db, account, [], fake.google.mailbox(account).cursor(), clock - HOUR);
  }
  logs = [];
  asked = 0;
  doubt = async () => ({ picks: [] });
  await setActive(db, true);
  await updateLabel(db, 'notification', { digest: true });
  await addRule(db, { match: { from: ['builds@ci.example.org'] }, labelId: 'notification' }, 'user');
});

const T = SEVEN - 2 * HOUR;
const BUILDS = 'builds@ci.example.org';

interface Archived {
  digest?: boolean;
  byUser?: boolean;
  /** Placed by the model, not a rule. */
  guessed?: boolean;
  ruleId?: string;
  from?: string;
  subject?: string;
  account?: string;
}
/** A message of the label's, decided as `was` says and archived at `at`. Gives its decision and its archive. */
async function archived(id: string, was: Archived = {}, at = T): Promise<{ decided: number; action: number }> {
  const account = was.account ?? ACCOUNT;
  await recordSync(
    db,
    account,
    [facts({ accountId: account, messageId: id, subject: was.subject ?? `Subject ${id}`, from: email(was.from ?? BUILDS) })],
    '2',
    at,
  );
  const decided = await recordDecision(
    db,
    account,
    id,
    {
      disposition: 'archive',
      subscription: 'preserve',
      labelId: 'notification',
      stage: was.guessed ? 'model' : 'rules',
      reason: `Placed: ${id}`,
      ...(was.ruleId ? { ruleId: was.ruleId } : {}),
      ...(was.digest === false ? {} : { digest: true }),
    },
    { carryOut: true, byUser: was.byUser ?? false, now: at },
  );
  const action = await insertPendingAction(
    db,
    { accountId: account, messageId: id, type: 'archive', payload: { add: [], remove: ['INBOX'] }, originalLabels: ['INBOX'], decisionId: decided },
    at,
  );
  await finishAction(db, action, 'done', [], null, at);
  await settleDecision(db, decided, 'done');
  return { decided, action };
}

describe('a daily digest', () => {
  it('archives the label’s mail as it arrives, and puts it in the inbox once a day, from every mailbox', async () => {
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    clock += HOUR;
    await arrive(WORK, ['w1', 'Run 2 failed']);
    expect(boxOf(ACCOUNT).labelsOf('b1')).not.toContain('INBOX');
    expect(boxOf(WORK).labelsOf('w1')).not.toContain('INBOX');

    clock = SEVEN + 6 * 60_000;
    expect(await digestsDue()).toEqual([DIGEST]);
    await runWork(store, DIGEST, options(), clock + 60_000);
    const [digest] = delivered();
    expect(digest?.subject).toBe('Notifications digest for Wed, Nov 18: 2 messages');
    expect(digest?.text).toContain('Run 2 failed');
    expect(digest?.text).toContain('https://mail.google.com/mail/u/work%40example.com/#all/w1');
    expect(digest?.text).toContain('Wednesday, November 18 · 2 archived');
    expect(delivered(WORK)).toEqual([]);
    const [put] = digests();
    expect(put!.labelIds).toEqual(['INBOX', 'UNREAD', boxOf().labelId('mild/digest')]);
    expect(await raw(db).all('SELECT label_id, account_id, since, until, count, gmail_id FROM digests')).toEqual([
      { label_id: 'notification', account_id: ACCOUNT, since: SEVEN - 24 * HOUR, until: SEVEN, count: 2, gmail_id: put!.id },
    ]);
    expect(await raw(db).all("SELECT account_id, message_id, status FROM actions WHERE type = 'digest'")).toEqual([
      { account_id: ACCOUNT, message_id: null, status: 'done' },
    ]);
    expect(logs.at(-1)).toBe(`${ACCOUNT}: put 1 digest in the inbox`);
    expect(await digestsDue()).toEqual([]);

    // The next covers what came after this one, and nothing again.
    clock += HOUR;
    await arrive(ACCOUNT, ['b2', 'Run 3 passed']);
    clock = SEVEN + 24 * HOUR + 5 * 60_000;
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(delivered().map((d) => d.subject)).toEqual(['Notifications digest for Wed, Nov 18: 2 messages', 'Notifications digest for Thu, Nov 19: 1 message']);
    expect(delivered()[1]!.text).not.toContain('Run 1');
  });

  it('links back to the dashboard where the host says it is reached', async () => {
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    clock = SEVEN + 6 * 60_000;
    await runWork(store, DIGEST, { ...options(), dashboard: 'https://sift.example.com' }, clock + 60_000);
    expect(delivered()[0]!.text).toContain('Open in Mild: https://sift.example.com/?digest=1');
  });

  it('is due at the hour of the person’s own day, five minutes on, and only with something in it', async () => {
    await raw(db).run("UPDATE preferences SET digest_hour = 6, time_zone = 'America/Los_Angeles'");
    clock = Date.UTC(2026, 10, 18, 9);
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    // 6:00 in Los Angeles is 14:00 UTC.
    clock = Date.UTC(2026, 10, 18, 13, 59);
    expect(await digestsDue()).toEqual([]);
    clock = Date.UTC(2026, 10, 18, 14, 4);
    expect(await digestsDue()).toEqual([]);
    clock = Date.UTC(2026, 10, 18, 14, 5);
    expect(await digestsDue()).toEqual([DIGEST]);

    // An empty day begins nothing, and its window stays open for the next.
    await runWork(store, DIGEST, options(), clock + 60_000);
    clock += 24 * HOUR;
    expect(await digestsDue()).toEqual([]);
    clock += HOUR;
    await arrive(ACCOUNT, ['b2', 'Run 2 passed']);
    clock += 24 * HOUR;
    await runWork(store, DIGEST, options(), clock + 60_000);
    // The second waited two days for mail, and says so.
    expect(delivered().map((d) => d.subject)).toEqual([
      'Notifications digest for Wed, Nov 18: 1 message',
      'Notifications digest for Nov 18\u2009–\u200920: 1 message',
    ]);
    expect(await raw(db).all('SELECT since, until FROM digests ORDER BY id')).toEqual([
      { since: Date.UTC(2026, 10, 17, 14), until: Date.UTC(2026, 10, 18, 14) },
      { since: Date.UTC(2026, 10, 18, 14), until: Date.UTC(2026, 10, 20, 14) },
    ]);
  });

  it('waits while Mild is off', async () => {
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    await setActive(db, false);
    clock = SEVEN + HOUR;
    expect(await digestsDue()).toEqual([]);
  });

  it('lists only what Mild archived for the label by itself and that is still archived', async () => {
    await archived('in');
    await archived('answered', { byUser: true });
    await archived('kept-as-archive', { digest: false });
    await setActionStatus(db, (await archived('undone')).action, 'undone');
    await archived('later', {}, SEVEN + 60_000);
    await archived('then-answered');
    await recordDecision(
      db,
      ACCOUNT,
      'then-answered',
      { disposition: 'keep', subscription: 'preserve', labelId: 'notification', stage: 'rules', reason: 'you said' },
      { byUser: true, now: T },
    );

    clock = SEVEN + 5 * 60_000;
    await runWork(store, DIGEST, options(), clock + 60_000);
    const [digest] = delivered();
    expect(digest?.subject).toBe('Notifications digest for Wed, Nov 18: 1 message');
    expect(digest?.text).toContain('Subject in\n');
    for (const out of ['answered', 'kept-as-archive', 'undone', 'later', 'then-answered']) expect(digest?.text).not.toContain(`Subject ${out}\n`);
  });

  it('puts each digest in once, however often its step is run', async () => {
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    await archived('g1', { guessed: true, from: 'new@example.com' }, clock);
    clock = SEVEN + 5 * 60_000;

    // Gmail took it, but its answer was lost: the next run finds it rather than putting it in again.
    boxOf().fail('users.messages.insert', 'lost');
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(logs.at(-1)).toMatch(/Daily digests failed, will retry/);
    expect(await digestsDue()).toEqual([DIGEST]);
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(digests()).toHaveLength(1);
    expect(await raw(db).all('SELECT gmail_id FROM digests')).toEqual([{ gmail_id: digests()[0]!.id }]);
    expect(await raw(db).all("SELECT status FROM actions WHERE type = 'digest' ORDER BY id")).toEqual([{ status: 'done' }]);
    expect(asked).toBe(1);
    expect(await digestsDue()).toEqual([]);

    // Gmail never took it: the next run puts it in, as it was written.
    await arrive(ACCOUNT, ['b2', 'Run 2 passed']);
    await archived('g2', { guessed: true, from: 'newer@example.com' }, clock);
    clock += 24 * HOUR;
    boxOf().fail('users.messages.insert', 'network');
    await runWork(store, DIGEST, options(), clock + 60_000);
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(digests()).toHaveLength(2);
    expect(await raw(db).all("SELECT status FROM actions WHERE type = 'digest' ORDER BY id")).toEqual([
      { status: 'done' },
      { status: 'failed' },
      { status: 'done' },
    ]);
    expect(asked).toBe(2);
  });

  it('keeps track of a digest Gmail took, even once its mail has all been answered', async () => {
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    clock = SEVEN + 5 * 60_000;
    boxOf().fail('users.messages.insert', 'lost');
    await runWork(store, DIGEST, options(), clock + 60_000);
    await recordDecision(
      db,
      ACCOUNT,
      'b1',
      { disposition: 'keep', subscription: 'preserve', labelId: 'notification', stage: 'rules', reason: 'you said' },
      { byUser: true, now: clock },
    );

    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(digests()).toHaveLength(1);
    expect(await raw(db).all('SELECT gmail_id FROM digests')).toEqual([{ gmail_id: digests()[0]!.id }]);
    expect(await raw(db).all("SELECT status FROM actions WHERE type = 'digest'")).toEqual([{ status: 'done' }]);
    expect(await digestsDue()).toEqual([]);
  });

  it('heads the digest with what the model doubts, asked only about mail it placed itself, and goes without when it fails', async () => {
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    await archived('g1', { guessed: true, from: 'fund@example.com', subject: 'A payment is due' });
    let lines: Parameters<Doubter>[0]['lines'] = [];
    doubt = async (input) => {
      lines = input.lines;
      return { picks: [{ item: 1, why: 'Asks for a payment.' }], usage: { model: 'test/model', inputTokens: 900, outputTokens: 20, costUsd: 0.002 } };
    };
    clock = SEVEN + 5 * 60_000;
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(lines).toEqual([{ fromAddress: 'fund@example.com', subject: 'A payment is due', received: expect.any(String), placed: 'Placed: g1' }]);
    expect(delivered()[0]!.subject).toBe('Notifications digest for Wed, Nov 18: 2 messages, 1 to check');
    expect(delivered()[0]!.text).toMatch(/Not a clear fit\n\n {2}fund@example\.com: A payment is due\n {2}Asks for a payment\./);
    expect(await raw(db).get('SELECT model, error, input_tokens, cost_usd FROM digests')).toEqual({
      model: 'test/model',
      error: null,
      input_tokens: 900,
      cost_usd: 0.002,
    });

    await archived('g2', { guessed: true, from: 'other@example.com' }, clock + HOUR);
    doubt = async () => ({ failed: 'timeout' });
    clock += 24 * HOUR;
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(delivered()[1]!.subject).toBe('Notifications digest for Thu, Nov 19: 1 message');
    expect(await raw(db).all('SELECT error FROM digests ORDER BY id')).toEqual([{ error: null }, { error: 'timeout' }]);

    // Nothing the model placed: nothing to ask.
    await arrive(ACCOUNT, ['b2', 'Run 2 passed']);
    clock += 24 * HOUR;
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(asked).toBe(2);
    expect(await raw(db).get('SELECT model FROM digests ORDER BY id DESC LIMIT 1')).toEqual({ model: null });
  });

  it('is never taken for mail when it arrives', async () => {
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    clock = SEVEN + 5 * 60_000;
    const { api } = connectGmail(fake.google);
    const before = fake.google.mailbox(ACCOUNT).cursor();
    await runWork(store, DIGEST, options(), clock + 60_000);
    const { id } = digests()[0]!;
    /** The mailbox, with its history read from `cursor`. */
    const from = (cursor: string) => ({ id: ACCOUNT, number: 1, email: ACCOUNT, historyId: cursor });
    // By Gmail's id, without reading it, arriving or read; and by its Message-ID before Mild has that.
    expect(await syncWants(db, api, from(before))).toBe(false);
    expect(await syncAccount(db, api, from(before), () => clock)).toMatchObject({ added: [], skipped: 0 });
    let cursor = fake.google.mailbox(ACCOUNT).cursor();
    boxOf().change(id, { remove: ['UNREAD'] });
    expect(await syncWants(db, api, from(cursor))).toBe(false);
    cursor = fake.google.mailbox(ACCOUNT).cursor();
    boxOf().change('b1', { remove: ['UNREAD'] });
    expect(await syncWants(db, api, from(cursor))).toBe(true);
    expect(boxOf().asked('users.messages.get', id)).toEqual([]);
    await raw(db).run('UPDATE digests SET gmail_id = NULL');
    expect(await syncAccount(db, api, from(before), () => clock)).toMatchObject({ added: [], skipped: 1 });
    expect(await raw(db).get('SELECT count(*) AS n FROM messages WHERE id = ?', id)).toEqual({ n: 0 });
  });

  it('is the person’s mail while Inbox is on: recorded with its text, followed as it is read, and never triaged', async () => {
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    clock = SEVEN + 5 * 60_000;
    const { api } = connectGmail(fake.google);
    const before = fake.google.mailbox(ACCOUNT).cursor();
    await runWork(store, DIGEST, options(), clock + 60_000);
    await setMail(db, true, { now: clock });
    const { id } = digests()[0]!;
    const from = (cursor: string) => ({ id: ACCOUNT, number: 1, email: ACCOUNT, historyId: cursor });
    expect(await syncWants(db, api, from(before))).toBe(true);
    expect(await syncAccount(db, api, from(before), () => clock)).toMatchObject({ added: [], kept: 1 });
    expect(await raw(db).get('SELECT decided, label_ids FROM messages WHERE id = ?', id)).toEqual({
      decided: true,
      label_ids: ['INBOX', 'UNREAD', boxOf().labelId('mild/digest')],
    });
    expect(await raw(db).get('SELECT count(*) AS n FROM mail_bodies WHERE message_id = ?', id)).toEqual({ n: 1 });
    expect(await raw(db).get('SELECT count(*) AS n FROM decisions WHERE message_id = ?', id)).toEqual({ n: 0 });

    const cursor = fake.google.mailbox(ACCOUNT).cursor();
    boxOf().change(id, { remove: ['UNREAD', 'INBOX'] });
    await syncAccount(db, api, from(cursor), () => clock);
    expect(await raw(db).get('SELECT label_ids FROM messages WHERE id = ?', id)).toEqual({ label_ids: [boxOf().labelId('mild/digest')] });
    expect(boxOf().asked('users.messages.get', id)).toHaveLength(1);
  });
});

describe('what may not belong in a digest', () => {
  /** What the person said of a decision of Mild's: a label, and what is done with the mail. */
  const say = async (decision: number, labelId: string, disposition: 'keep' | 'archive' | 'spam', { accountId = ACCOUNT, messageId = '', at = T } = {}) => {
    await db.insert(feedback).values({ accountId, decisionId: decision, verdict: 'right', disposition, labelId, via: 'dashboard', createdAt: at });
    if (messageId)
      await db
        .insert(examples)
        .values({ accountId, messageId, labelId, markedAt: at, status: 'captured', bodyText: '', ...(await exampleKeysOf(db, accountId, messageId)) });
  };
  const DAY_BEFORE = SEVEN - 30 * HOUR;
  /** A digest's worth, as `sendDigests` reads it. */
  const now = async () => {
    const items = await digestItems(db, 'notification', SEVEN - 24 * HOUR, SEVEN);
    const { doubts, unsure, sure } = await placing(db, 'notification', items, SEVEN);
    const of = (decision: number) => items.find((i) => i.decisionId === decision)!.messageId;
    return {
      doubts: doubts.map((d) => [of(d.decision), d.because, ...(d.labelId ? [d.labelId] : [])]),
      unsure: unsure.map((u) => u.item.messageId),
      owner: unsure.map((u) => u.owner),
      sure: [...sure].map(of),
      otherwise: unsure.flatMap((u) => (u.otherwise ? [of(u.otherwise.decision)] : [])),
    };
  };
  /** A label whose senders come back: `KNOWN_AFTER` of its mail, from four of them. */
  const known = async () => {
    for (let i = 0; i < 20; i++) await archived(`old${i}`, { guessed: true, from: `s${i % 4}@example.com` }, DAY_BEFORE);
  };

  it('is never what a rule of the person’s placed, and may be what the model read or a rule Mild made did', async () => {
    const learned = await addRule(db, { match: { from: ['learned@example.com'] }, labelId: 'notification' }, 'learned');
    const theirs = (await listRules(db)).find((r) => r.id !== learned)!.id;
    const removed = await addRule(db, { match: { from: ['removed@example.com'] }, labelId: 'notification' }, 'user');
    await archived('ruled', { ruleId: theirs });
    await archived('learned', { from: 'learned@example.com', ruleId: learned });
    await archived('worded', { from: 'worded@example.com', guessed: true, ruleId: theirs });
    // One they took away may be one that was wrong.
    await archived('removed', { from: 'removed@example.com', ruleId: removed });
    await removeRule(db, removed);
    expect(await now()).toMatchObject({ doubts: [], sure: ['ruled'], unsure: ['learned', 'worded', 'removed'] });
  });

  it('is mail from a sender whose last they kept, in the inbox or from Gmail, or said was something else', async () => {
    const from = (name: string) => ({ guessed: true, from: `${name}@example.com` });
    await say((await archived('k0', from('kept'), DAY_BEFORE)).decided, 'everything_else', 'keep');
    // Moved back in Gmail, the mail keeps its label.
    await say((await archived('g0', from('gmail'), DAY_BEFORE)).decided, 'notification', 'keep');
    await say((await archived('m0', { ...from('moved'), account: WORK }, DAY_BEFORE)).decided, 'transactional', 'archive', { accountId: WORK });
    for (const id of ['kept', 'gmail', 'moved']) await archived(id, from(id));
    expect((await now()).doubts).toEqual([
      ['kept', 'kept'],
      ['gmail', 'kept'],
      ['moved', 'moved', 'transactional'],
    ]);
    // Their latest answer is the one that counts.
    await say((await archived('k1', from('kept'), DAY_BEFORE)).decided, 'notification', 'archive', { at: T + 1 });
    expect((await now()).doubts.map(([id]) => id)).toEqual(['gmail', 'moved']);
    expect((await now()).unsure).toEqual(['kept']);
  });

  it('leaves a sender who sends a lot to the model, told what the person did', async () => {
    await say((await archived('b0', { guessed: true }, DAY_BEFORE)).decided, 'everything_else', 'keep');
    for (let i = 1; i <= 4; i++) await archived(`b${i}`, { guessed: true });
    expect(await now()).toMatchObject({ doubts: [], unsure: ['b1', 'b2', 'b3', 'b4'], owner: Array(4).fill('kept their last one in the inbox') });

    // Told nothing, the digest still raises their newest.
    expect((await now()).otherwise).toHaveLength(1);
    doubt = async () => ({ failed: 'timeout' });
    clock = SEVEN + 5 * 60_000;
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(delivered()[0]!.subject).toMatch(/, 1 to check$/);
  });

  it('is not vouched for by one of the sender’s they marked spam, which keeps its label in Gmail', async () => {
    const from = { guessed: true, from: 'promo@example.com', subject: 'Deploy 41 finished' };
    await say((await archived('p0', from, DAY_BEFORE)).decided, 'notification', 'spam', { messageId: 'p0' });
    await archived('p1', from);
    expect(await now()).toMatchObject({ doubts: [], sure: [], unsure: ['p1'] });
  });

  it('is asked of the model once more when the first asking was cut off, and only once', async () => {
    await archived('g1', { guessed: true });
    clock = SEVEN + 5 * 60_000;
    doubt = async () => {
      throw new Error('cut off');
    };
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(delivered()).toEqual([]);
    doubt = async () => ({ picks: [{ item: 1, why: 'Asks for a payment.' }] });
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(delivered()[0]!.text).toContain('Asks for a payment.');
    expect(await raw(db).get('SELECT error FROM digests')).toEqual({ error: null });

    await archived('g2', { guessed: true, from: 'other@example.com' }, clock + HOUR);
    clock += 24 * HOUR;
    asked = 0;
    doubt = async () => {
      throw new Error('cut off');
    };
    for (let i = 0; i < 3; i++) await runWork(store, DIGEST, options(), clock + 60_000);
    expect(asked).toBe(2);
    expect(delivered()).toHaveLength(2);
  });

  it('is told apart from mail of another mailbox with the same id', async () => {
    await say((await archived('k0', { guessed: true, from: 'kept@example.com' }, DAY_BEFORE)).decided, 'everything_else', 'keep');
    const { decided } = await archived('same', { guessed: true, from: 'kept@example.com' });
    await archived('same', { guessed: true, from: 'other@example.com', account: WORK });
    const items = await digestItems(db, 'notification', SEVEN - 24 * HOUR, SEVEN);
    expect((await placing(db, 'notification', items, SEVEN)).doubts.map((d) => d.decision)).toEqual([decided]);
  });

  it('is a sender’s first mail under a label whose senders come back, and only the first', async () => {
    await archived('n1', { guessed: true, from: 'new@example.com' });
    await archived('n2', { guessed: true, from: 'new@example.com' });
    await archived('s', { guessed: true, from: 's0@example.com' });
    // The label's first digest: everyone is new.
    expect(await now()).toMatchObject({ doubts: [], unsure: ['n1', 'n2', 's'] });
  });

  it('raises a new sender once the label is known, and not where nearly every sender is new', async () => {
    await known();
    await archived('n1', { guessed: true, from: 'new@example.com' });
    await archived('n2', { guessed: true, from: 'new@example.com' });
    await archived('s', { guessed: true, from: 's0@example.com' });
    expect(await now()).toMatchObject({ doubts: [['n1', 'first']], unsure: ['n2', 's'] });

    for (let i = 0; i < 40; i++) await archived(`once${i}`, { guessed: true, from: `once${i}@example.com` }, DAY_BEFORE);
    expect((await now()).doubts).toEqual([]);
  });

  it('asks nothing about mail like one of the sender’s they agreed about, and still asks about any other', async () => {
    const { decided } = await archived('d0', { guessed: true, from: 'deploys@example.com', subject: 'Deploy 41 finished for site' }, DAY_BEFORE);
    await say(decided, 'notification', 'archive', { messageId: 'd0' });
    await archived('d1', { guessed: true, from: 'deploys@example.com', subject: 'Deploy 42 finished for site' });
    await archived('d2', { guessed: true, from: 'deploys@example.com', subject: 'Your card was declined' });
    expect(await now()).toMatchObject({ doubts: [], sure: ['d1'], unsure: ['d2'] });
  });

  it('is shown in Mild as the email has it, until the person answers, and only of the mailboxes asked for', async () => {
    await known();
    clock = SEVEN - 24 * HOUR + 5 * 60_000;
    await runWork(store, DIGEST, options(), clock + 60_000);
    clock = T;
    await arrive(ACCOUNT, ['b1', 'Run 1 passed']);
    const { decided } = await archived('n1', { guessed: true, from: 'new@example.com', subject: 'Hello there' });
    await archived('w1', { guessed: true, from: 'work@example.org', subject: 'At work', account: WORK });
    clock = SEVEN + 5 * 60_000;
    await runWork(store, DIGEST, options(), clock + 60_000);
    expect(delivered()[1]!.text).toContain('First time Mild filed them here\n\n');
    const shown = async (sees: (account: string) => boolean = () => true) => plain(await digestShown(db, ACCOUNT, digests()[1]!.id, sees))!;
    expect(await shown()).toMatchObject({
      labelName: 'Notifications',
      doubtful: [{ title: 'First time Mild filed them here', mail: [{ messageId: 'w1' }, { messageId: 'n1', decisionId: decided, why: '', preview: null }] }],
      senders: [{ count: 1, conversations: [[{ messageId: 'b1', subject: 'Run 1 passed' }]] }],
      repositories: [],
    });
    // The first lines are the message's own, where Inbox keeps them, not those of one with its id in another mailbox.
    for (const [accountId, text] of [
      [ACCOUNT, 'Hello, this is new.'],
      [WORK, 'Not this.'],
    ] as const) {
      if (accountId === WORK) await recordSync(db, WORK, [facts({ accountId: WORK, messageId: 'n1', subject: 'Other' })], '3', T);
      const preview = sealPart(db, accountId, 'n1', 'preview', text);
      await db.insert(mailBodies).values({ accountId, messageId: 'n1', bodyText: sealPart(db, accountId, 'n1', 'text', text)!, preview, fetchedAt: T });
    }
    expect((await shown()).doubtful[0]!.mail.map((m) => m.preview)).toEqual([null, 'Hello, this is new.']);
    expect((await shown((a) => a === ACCOUNT)).doubtful[0]!.mail.map((m) => m.messageId)).toEqual(['n1']);

    // One from before there were doubts, whose picks were worth a look, doubts nothing.
    const [{ id, highlights } = { id: 0, highlights: '' }] = await raw(db).all<{ id: number; highlights: string }>(
      'SELECT id, highlights FROM digests ORDER BY id DESC LIMIT 1',
    );
    await raw(db).run('UPDATE digests SET highlights = ? WHERE id = ?', sealJson(db, digestName(db, id), [{ id: 'n1', why: 'The only one.' }]), id);
    expect((await shown()).doubtful).toEqual([]);
    await raw(db).run('UPDATE digests SET highlights = ? WHERE id = ?', highlights, id);

    // Agreed, it belongs with the rest.
    await say(decided, 'notification', 'archive');
    const after = await shown((a) => a === ACCOUNT);
    expect(after.doubtful).toEqual([]);
    expect(after.senders.map((s) => s.count)).toEqual([1, 1]);
    expect(await digestShown(db, ACCOUNT, 'b1', () => true)).toBeNull();
  });
});
