import { beforeEach, describe, expect, it } from 'vitest';
import { listThreads } from '../src/dashboard/queries/mail.ts';
import { scopeFor } from '../src/dashboard/scope.ts';
import { memoryEphemeral } from '../src/ephemeral/ephemeral.ts';
import { plain } from '../src/plain.ts';
import { loadKeyring } from '../src/secrets.ts';
import { rekeyContent, sealPart } from '../src/store/content.ts';
import { dropTextBefore } from '../src/store/copies.ts';
import { indexKept, keepText, recordKept, searchDue } from '../src/store/kept.ts';
import { recordLabels, recordSync } from '../src/store/messages.ts';
import { setMail } from '../src/store/preferences.ts';
import { mailBodies } from '../src/store/query.ts';
import { excerptOf, foundWords, indexTerms, matches, messageTerms, readOf, searchOf, wordsOf } from '../src/store/search.ts';
import type { Sql } from '../src/store/sql.ts';
import { runOnce } from '../src/work/run.ts';
import { connectGmail, fakeGoogle, freshStore, personWith, raw } from './fixtures.ts';
import { ACCOUNT, email, facts } from './helpers.ts';

const A = loadKeyring({ MILD_KEY: 'search-a' });
const B_AFTER_A = loadKeyring({ MILD_KEY: 'search-b', MILD_OLD_KEYS: 'search-a' });
const ada = { address: 'ada@example.org', domain: 'example.org', name: 'Ada Lovelace' };
const scope = scopeFor([ACCOUNT], true);
const read = { hasAttachments: false } as const;
const fake = fakeGoogle();
const file = (name: string) => ({ part: '2', name, type: 'application/pdf', size: 10, gmailId: name });

describe('the words search reads', () => {
  it('are runs of letters and digits, lowercased, with accents taken off', () => {
    expect(wordsOf('Café au LAIT, déjà-vu: order #1042 — Ünïcödé')).toEqual(['cafe', 'au', 'lait', 'deja', 'vu', 'order', '1042', 'unicode']);
    expect(wordsOf('ada@example.org')).toEqual(['ada', 'example', 'org']);
  });

  it('are indexed whole and by their starts, from three letters to six', () => {
    expect([...indexTerms(['roofing', 'on'])]).toEqual(['=roofing', '^roo', '^roof', '^roofi', '^roofin', '=on']);
  });
});

/** A message with `text`, from Ada to Grace about `subject`, with the files named. */
const message = (text: string, subject = '', files: string[] = []) =>
  readOf({ text, subject, files, fromName: 'Ada Lovelace', fromAddress: 'ada@example.org', to: [{ name: 'Grace Hopper', address: 'grace@example.net' }] });

describe('a search', () => {
  const words = message('the roofing invoice from march cafe');
  const found = (typed: string) => matches(words, searchOf(typed)!);

  it('needs every word, in any order, the last also as the start of one, case and accents aside', () => {
    expect(found('March INVOICE')).toBe(true);
    expect(found('invoice march')).toBe(true);
    expect(found('invoice april')).toBe(false);
    expect(found('roo')).toBe(true);
    expect(found('roofing inv')).toBe(true);
    expect(found('Café')).toBe(true);
  });

  it('matches every word but the last whole, and a word under three letters typed alone whole too', () => {
    expect(found('roof invoice')).toBe(false);
    expect(found('march fr')).toBe(true);
    expect(found('fr')).toBe(false);
    expect(found('from march')).toBe(true);
    expect(searchOf(' ,. ')).toBeNull();
  });
});

describe('Inbox’s search', () => {
  let db: Sql;

  beforeEach(async () => {
    ({ db } = await personWith(A, ACCOUNT));
    await setMail(db, true);
    await recordSync(
      db,
      ACCOUNT,
      [
        facts({ messageId: 'q', threadId: 'roof', subject: 'Quote', from: ada, receivedAt: 100, labelIds: ['INBOX'] }),
        facts({ messageId: 'r', threadId: 'roof', subject: 'Re: Quote', from: ada, receivedAt: 200, labelIds: ['INBOX'] }),
        facts({ messageId: 'news', threadId: 'news', subject: 'Widgets weekly', receivedAt: 300 }),
      ],
      '2',
    );
    await keepText(db, ACCOUNT, 'q', { text: 'Here is the quote for the roof.', html: null, read }, 100);
    await keepText(db, ACCOUNT, 'r', { text: 'The invoice is attached. Merci, Hélène', html: null, read }, 200);
    await keepText(db, ACCOUNT, 'news', { text: 'Five stories about widgets.', html: null, read }, 300);
  });

  const found = async (q: string, query: Partial<Parameters<typeof listThreads>[2]> = {}) =>
    plain(await listThreads(db, scope, { q, ...query })).threads.map((t) => [t.threadId, t.place]);

  it('finds words in a message’s text, its sender and its subject, every one in one message, newest conversation first', async () => {
    expect(await found('invoice')).toEqual([['roof', 'inbox']]);
    expect(await found('helene merci')).toEqual([['roof', 'inbox']]);
    expect(await found('lovelace')).toEqual([['roof', 'inbox']]);
    expect(await found('widgets')).toEqual([['news', 'inbox']]);
    expect(await found('the')).toEqual([['roof', 'inbox']]);
    expect(await found('roof invoice')).toEqual([]);
    expect(await found('wid')).toEqual([['news', 'inbox']]);
    expect(await found('example')).toEqual([
      ['news', 'inbox'],
      ['roof', 'inbox'],
    ]);
  });

  it('gives the part of the text it found, of the newest message it found it in, and nothing for a sender or without a search', async () => {
    const excerpts = async (q: string) => plain(await listThreads(db, scope, { q })).threads.map((t) => t.excerpt);
    // The newer message has it in its subject alone.
    expect(await excerpts('quote')).toEqual([null]);
    expect(await excerpts('roof')).toEqual(['Here is the quote for the roof.']);
    expect(await excerpts('lovelace')).toEqual([null]);
    expect(await excerpts('')).toEqual([null, null]);
  });

  it('looks past the inbox, saying where the conversation is, but not into spam or trash', async () => {
    await recordLabels(db, ACCOUNT, 'q', []);
    await recordLabels(db, ACCOUNT, 'r', []);
    expect(await found('roof')).toEqual([['roof', 'archived']]);
    expect(plain(await listThreads(db, scope, {})).threads.map((t) => t.threadId)).toEqual(['news']);
    await recordLabels(db, ACCOUNT, 'q', ['SENT']);
    await recordLabels(db, ACCOUNT, 'r', ['SENT']);
    expect(await found('roof')).toEqual([['roof', 'sent']]);
    await recordLabels(db, ACCOUNT, 'news', ['SPAM']);
    expect(await found('widgets')).toEqual([]);
  });

  it('lists Archive, Sent and Spam as Gmail does, and searches each alone', async () => {
    const listed = async (folder: 'archived' | 'sent' | 'spam', q?: string) =>
      plain(await listThreads(db, scope, { folder, ...(q ? { q } : {}) })).threads.map((t) => [t.threadId, t.place]);
    await recordSync(
      db,
      ACCOUNT,
      [
        facts({ messageId: 'mine', threadId: 'mine', subject: 'Gutters', receivedAt: 400, labelIds: ['SENT'] }),
        facts({ messageId: 'asked', threadId: 'asked', subject: 'Chimney', receivedAt: 500, labelIds: ['SENT'] }),
        facts({ messageId: 'answer', threadId: 'asked', subject: 'Re: Chimney', from: ada, receivedAt: 600, labelIds: ['INBOX'] }),
      ],
      '3',
    );
    await keepText(db, ACCOUNT, 'answer', { text: 'The flue is clear.', html: null, read }, 600);
    expect(await listed('archived')).toEqual([]);
    expect(await listed('sent')).toEqual([
      ['asked', 'inbox'],
      ['mine', 'sent'],
    ]);
    expect(await listed('spam')).toEqual([]);

    await recordLabels(db, ACCOUNT, 'answer', []);
    await recordLabels(db, ACCOUNT, 'r', ['SPAM']);
    expect(await listed('archived')).toEqual([['asked', 'archived']]);
    // The rest of the conversation is still in the inbox, and the message in spam is in Spam alone.
    expect(await listed('spam')).toEqual([['roof', 'spam']]);
    expect(await listed('spam', 'invoice')).toEqual([['roof', 'spam']]);
    expect(await listed('archived', 'flue')).toEqual([['asked', 'archived']]);
    expect(await listed('archived', 'widgets')).toEqual([]);
    expect(await found('invoice')).toEqual([]);
  });

  it('holds to the other filters, and finds nothing in a mailbox it may not read', async () => {
    expect(await found('example', { from: [ada.address] })).toEqual([['roof', 'inbox']]);
    expect(await found('example', { since: 250 })).toEqual([['news', 'inbox']]);
    expect(plain(await listThreads(db, scopeFor(['other@example.org'], false), { q: 'invoice' })).threads).toEqual([]);
  });

  it('drops a message its index lets through that does not have the words', async () => {
    await db.update(mailBodies).set({ search: new Uint8Array(128).fill(0xff) });
    expect(await found('quote')).toEqual([['roof', 'inbox']]);
    expect(await found('nowhere')).toEqual([]);
  });

  it('pages through what matches, newest first', async () => {
    for (let i = 0; i < 60; i++) {
      await recordKept(
        db,
        ACCOUNT,
        { facts: facts({ messageId: `m${i}`, threadId: `t${i}`, receivedAt: 1000 + i }), text: { text: 'Gutters too.', html: null, read } },
        0,
      );
    }
    const first = plain(await listThreads(db, scope, { q: 'gutters' }));
    expect(first.threads).toHaveLength(50);
    expect(first.threads[0]?.threadId).toBe('t59');
    const rest = plain(await listThreads(db, scope, { q: 'gutters', before: first.next! }));
    expect(rest.next).toBeNull();
    expect(new Set([...first.threads, ...rest.threads].map((t) => t.threadId)).size).toBe(60);
  });

  it('goes with the text: turning Inbox off, and the window letting it go', async () => {
    await recordLabels(db, ACCOUNT, 'q', []);
    await dropTextBefore(db, 150);
    expect(await found('roof')).toEqual([]);
    expect(await found('quote')).toEqual([['roof', 'inbox']]);
    expect(await raw(db).all('SELECT message_id FROM mail_bodies WHERE search IS NOT NULL ORDER BY 1')).toEqual([{ message_id: 'news' }, { message_id: 'r' }]);
    await setMail(db, false);
    expect(await raw(db).all('SELECT search FROM mail_bodies')).toEqual([]);
  });

  it('finds text kept before there was an index once a pass has indexed it, and a second pass changes nothing', async () => {
    await recordSync(db, ACCOUNT, [facts({ messageId: 'old', threadId: 'old', subject: 'Chimney', receivedAt: 50 })], '3');
    await db
      .insert(mailBodies)
      .values({ accountId: ACCOUNT, messageId: 'old', bodyText: sealPart(db, ACCOUNT, 'old', 'text', 'Soot everywhere.')!, fetchedAt: 0 });
    expect(await searchDue(db, ACCOUNT)).toBe(true);
    expect(await found('soot')).toEqual([]);
    const results = await runOnce(db, { ephemeral: memoryEphemeral(), connect: () => connectGmail(fake.google), log: () => {} });
    expect(results[0]).toMatchObject({ indexed: 1 });
    expect(await searchDue(db, ACCOUNT)).toBe(false);
    expect(await found('soot chimney')).toEqual([['old', 'inbox']]);
    expect(plain(await listThreads(db, scope, {})).threads.find((t) => t.threadId === 'old')?.preview).toBe('Soot everywhere.');
    expect(await raw(db).all("SELECT preview IS NOT NULL AS previewed FROM mail_bodies WHERE message_id = 'old'")).toEqual([{ previewed: true }]);
    expect(await indexKept(db, ACCOUNT, 10, () => false)).toBe(0);
  });

  it('takes Gmail’s operators: who it is from and to, a phrase, either word, not one, where it is, when it came, its files and whether it is read', async () => {
    const day = 86_400_000;
    await recordSync(
      db,
      ACCOUNT,
      [
        facts({
          messageId: 'plans',
          threadId: 'plans',
          subject: 'Floor plans',
          from: email('grace@example.net'),
          to: [ada],
          receivedAt: 40 * day,
          labelIds: ['SENT'],
        }),
        facts({ messageId: 'junk', threadId: 'junk', subject: 'Roof deals', receivedAt: 41 * day, labelIds: ['SPAM'] }),
      ],
      '3',
    );
    await keepText(
      db,
      ACCOUNT,
      'plans',
      { text: 'The roof plans, drawn up.', html: null, read: { hasAttachments: true }, attachments: [file('plans.pdf')] },
      0,
    );
    await keepText(db, ACCOUNT, 'junk', { text: 'Cheap roof repair.', html: null, read }, 0);
    const now = 42 * day;
    const at = async (q: string) => (await found(q, { now })).map(([thread]) => thread);
    expect(await at('roof')).toEqual(['plans', 'roof']);
    expect(await at('from:ada roof')).toEqual(['roof']);
    expect(await at('to:lovelace')).toEqual(['plans']);
    expect(await at('subject:quote')).toEqual(['roof']);
    expect(await at('filename:pdf')).toEqual(['plans']);
    expect(await at('has:attachment')).toEqual(['plans']);
    expect(await at('-has:attachment roof')).toEqual(['roof']);
    expect(await at('"roof plans"')).toEqual(['plans']);
    expect(await at('"plans roof"')).toEqual([]);
    expect(await at('invoice OR drawn')).toEqual(['plans', 'roof']);
    expect(await at('roof -drawn')).toEqual(['roof']);
    expect(await at('in:sent')).toEqual(['plans']);
    expect(await at('in:spam')).toEqual(['junk']);
    expect(await at('in:anywhere roof')).toEqual(['junk', 'plans', 'roof']);
    expect(await at('is:unread')).toEqual(['news']);
    expect(await at('newer_than:3d')).toEqual(['plans']);
    expect(await at('before:1970/01/02')).toEqual(['news', 'roof']);
    expect(await at('label:nothing')).toEqual([]);
  });

  it('reads an index made before it had fields by its words alone, and the pass makes it again', async () => {
    await db.update(mailBodies).set({ searchVersion: 1 });
    expect(await found('from:ada invoice')).toEqual([['roof', 'inbox']]);
    expect(await searchDue(db, ACCOUNT)).toBe(true);
    expect(await indexKept(db, ACCOUNT, 10, () => false)).toBe(3);
    expect(await raw(db).all('SELECT DISTINCT search_version FROM mail_bodies')).toEqual([{ search_version: 2 }]);
    expect(await found('from:ada invoice')).toEqual([['roof', 'inbox']]);
  });

  it('is made again under a new key, and the old one finds nothing in it', async () => {
    const before = await raw(db).all<{ search: Uint8Array }>("SELECT search FROM mail_bodies WHERE message_id = 'r'");
    db = await (await freshStore(B_AFTER_A)).user(db.person!);
    await rekeyContent(db);
    const after = await raw(db).all<{ search: Uint8Array }>("SELECT search FROM mail_bodies WHERE message_id = 'r'");
    expect(Buffer.from(after[0]!.search).equals(Buffer.from(before[0]!.search))).toBe(false);
    expect(await found('invoice')).toEqual([['roof', 'inbox']]);
  });
});

describe('what a message is found by', () => {
  it('is its text, its sender’s name and address, its recipients’, its subject and its files’ names, each field also by its own name', () => {
    const terms = messageTerms(message('Hi.', 'Lunch', ['menu.pdf']));
    for (const word of ['hi', 'ada', 'lovelace', 'grace', 'hopper', 'net', 'lunch', 'menu', 'pdf']) expect(terms.has(`=${word}`)).toBe(true);
    expect([...terms].filter((t) => /^[a-z]+=/.test(t)).toSorted()).toEqual(
      [
        'file=menu',
        'file=pdf',
        'from=ada',
        'from=example',
        'from=lovelace',
        'from=org',
        'subject=lunch',
        'to=grace',
        'to=hopper',
        'to=example',
        'to=net',
      ].toSorted(),
    );
    expect(terms.has('from^lov')).toBe(true);
    expect(terms.has('hi^')).toBe(false);
  });
});

describe('Gmail’s operators', () => {
  const lunch = message('Shall we get lunch on Thursday? The roof can wait.', 'Lunch plans', ['menu.pdf']);
  const found = (typed: string) => matches(lunch, searchOf(typed)!);

  it('narrow words to who sent it, whom it went to, its subject and its files’ names', () => {
    expect(found('from:ada')).toBe(true);
    expect(found('from:grace')).toBe(false);
    expect(found('to:grace')).toBe(true);
    expect(found('cc:hopper')).toBe(true);
    expect(found('to:ada')).toBe(false);
    expect(found('subject:lunch')).toBe(true);
    expect(found('subject:roof')).toBe(false);
    expect(found('filename:pdf')).toBe(true);
    expect(found('filename:menu thursday')).toBe(true);
    expect(found('from:"Ada Lovelace"')).toBe(true);
    expect(found('from:ada@example.org')).toBe(true);
  });

  it('find a phrase in order, either of a choice, and not a word', () => {
    expect(found('"lunch on thursday"')).toBe(true);
    expect(found('"thursday on lunch"')).toBe(false);
    expect(found('"roof can"')).toBe(true);
    expect(found('march OR thursday')).toBe(true);
    expect(found('{march april}')).toBe(false);
    expect(found('{march roof}')).toBe(true);
    expect(found('from:{grace ada}')).toBe(true);
    expect(found('lunch -roof')).toBe(false);
    expect(found('lunch -march')).toBe(true);
    expect(found('-from:ada')).toBe(false);
  });

  it('take where it is, when it came and whether it has files to the record, and are words where Mild has no such operator', () => {
    const now = Date.UTC(2026, 11, 2);
    expect(searchOf('in:sent is:unread -in:inbox', now)).toMatchObject({
      clauses: [],
      labels: [
        { id: 'SENT', not: false },
        { id: 'UNREAD', not: false },
        { id: 'INBOX', not: true },
      ],
      junk: false,
    });
    expect(searchOf('is:read', now)?.labels).toEqual([{ id: 'UNREAD', not: true }]);
    expect(searchOf('in:spam', now)).toMatchObject({ junk: true, labels: [{ id: 'SPAM', not: false }] });
    expect(searchOf('in:anywhere roof', now)).toMatchObject({ junk: true, labels: [] });
    expect(searchOf('has:attachment', now)?.files).toBe(true);
    expect(searchOf('-has:attachment', now)?.files).toBe(false);
    expect(searchOf('after:2026/03/01 before:2026-04-01', now)).toMatchObject({ after: Date.UTC(2026, 2, 1), before: Date.UTC(2026, 3, 1) });
    expect(searchOf('newer_than:2d', now)?.after).toBe(now - 2 * 86_400_000);
    expect(searchOf('older_than:1y', now)?.before).toBe(now - 365 * 86_400_000);
    expect(searchOf('label:"Cold outreach"', now)?.label).toEqual(['Cold outreach']);
    expect(found('lunch:plans')).toBe(true);
  });

  it('show the part of a long text the search found, and none when something else was found', () => {
    const text =
      'Glad you like the second version.\nI will send the final files tonight, and once you have\nchecked them the Café invoice for the second half.';
    const at = (typed: string) => excerptOf(text, searchOf(typed)!);
    expect(at('second')).toMatch(/^Glad you like the second version\. I will/);
    expect(at('invo')).toBe('…and once you have checked them the Café invoice for the second half.');
    expect(at('cafe')).toContain('Café invoice');
    // The phrase, not the first of its words.
    expect(at('"second half"')).toMatch(/^….*the second half\.$/);
    expect(at('from:glad')).toBeNull();
    expect(at('from:ada invoice')).toContain('invoice');
    expect(at('roof')).toBeNull();
    expect(at('is:unread -second')).toBeNull();
  });

  it('mark the words found by, not those a search leaves out', () => {
    expect(foundWords(searchOf('from:ada "roof can" -march inv')!)).toEqual([
      { word: 'ada', start: false },
      { word: 'roof', start: false },
      { word: 'can', start: false },
      { word: 'inv', start: true },
    ]);
  });
});
