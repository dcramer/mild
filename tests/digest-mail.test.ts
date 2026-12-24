import { describe, expect, it } from 'vitest';
import { type Doubt, LISTED, layout, newestOfEach } from '../src/digest/layout.ts';
import { type Digest, type DigestEntry, toRfc822, writeDigest } from '../src/digest/mail.ts';
import { HOUR } from './helpers.ts';

const until = Date.UTC(2026, 10, 18, 15, 0);

const entry = (
  id: string,
  hoursAgo: number,
  subject: string,
  from: DigestEntry['from'] = { name: 'Builds', address: 'builds@ci.example.org' },
): DigestEntry => ({
  accountId: 'me@example.org',
  id,
  from,
  subject,
  receivedAt: until - hoursAgo * HOUR,
  sure: true,
});
const unsure = (...of: Parameters<typeof entry>): DigestEntry => ({ ...entry(...of), sure: false });
const REPOS = { name: 'Ada Lovelace', address: 'notifications@code.example.com' };

const RUNS = [entry('a1', 5, 'Run passed'), entry('a2', 1, 'Run failed'), entry('a3', 3, 'Run passed again')];

/** `doubts`: why a message may not belong, by its id. */
const digest = ({ doubts = new Map(), entries = RUNS, ...over }: Partial<Digest> & { doubts?: ReadonlyMap<string, Doubt> } = {}): Digest => ({
  id: 12,
  label: { id: 'notifications', name: 'Notifications', gmailLabel: 'mild/notifications' },
  mailbox: 'me@example.org',
  since: until - 24 * HOUR,
  until,
  entries: entries.map((e) => ({ ...e, ...(doubts.has(e.id) ? { doubt: doubts.get(e.id)! } : {}) })),
  timeZone: 'America/Los_Angeles',
  ...over,
});

const decode = (raw: string) => {
  const [, ...parts] = raw.split('--sift-digest-part');
  return parts
    .filter((p) => !p.startsWith('--'))
    .map((p) => {
      const [head = '', body = ''] = p.split('\r\n\r\n');
      return {
        type: /Content-Type: ([^;]+)/.exec(head)?.[1],
        body: new TextDecoder().decode(Uint8Array.from(atob(body.replace(/\r\n/g, '')), (c) => c.charCodeAt(0))),
      };
    });
};

describe('layout', () => {
  const NONE = () => undefined;

  it('puts what is in doubt first, by why: what the person said, the model’s word, then what is only new', () => {
    const entries = ['new', 'odd', 'moved', 'kept', 'fine'].map((id, i) => entry(id, i, `Subject ${id}`));
    const doubts = new Map(
      Object.entries({
        new: { because: 'first', why: '' },
        odd: { why: 'Asks for a payment.' },
        moved: { because: 'moved', label: 'Receipts', why: '' },
        kept: { because: 'kept', why: '' },
      } as const),
    );
    const { doubtful, senders } = layout(entries, (e) => doubts.get(e.id as 'new'));
    expect(doubtful.map((d) => [d.title, d.mail.map((m) => [m.message.id, m.why])])).toEqual([
      ['You kept their last one in your inbox', [['kept', '']]],
      ['You said their last one was Receipts', [['moved', '']]],
      ['Not a clear fit', [['odd', 'Asks for a payment.']]],
      ['First time Mild filed them here', [['new', '']]],
    ]);
    expect(senders.map((s) => s.count)).toEqual([1]);
  });

  it('groups mail about a repository by it, whoever wrote, the busiest first', () => {
    const entries = [
      entry('r1', 1, 'Re: [acme/site] Fix the footer (PR #4)', REPOS),
      entry('r2', 2, '[acme/site] Fix the footer (PR #4)', { ...REPOS, name: 'Bo' }),
      entry('r3', 0.5, '[acme/docs] Run failed', REPOS),
      entry('n1', 3, '[Urgent] Read this', { address: 'boss@example.com' }),
    ];
    const { senders, repositories } = layout(entries, NONE);
    expect(repositories.map((r) => [r.title, r.conversations.map((c) => c.map((m) => m.id))])).toEqual([
      ['acme/site', [['r1', 'r2']]],
      ['acme/docs', [['r3']]],
    ]);
    expect(senders.map((s) => s.title)).toEqual(['boss@example.com']);
  });

  it('never folds a repository’s name written by someone else in with it', () => {
    const { repositories } = layout(
      [entry('r1', 1, '[acme/site] Run failed', REPOS), entry('x1', 2, '[acme/site] Run failed', { address: 'x@evil.example.com' })],
      NONE,
    );
    expect(repositories.map((r) => r.count)).toEqual([1, 1]);
  });

  it('names an address that writes under several names by itself, and keeps amounts apart', () => {
    const { senders } = layout(
      [entry('a', 1, 'You owe $12', { name: 'Ada', address: 'app@example.com' }), entry('b', 2, 'You owe $9,500', { name: 'Bo', address: 'App@example.com' })],
      NONE,
    );
    expect(senders.map((s) => [s.title, s.conversations.length])).toEqual([['app@example.com', 2]]);
  });

  it('stands for a noisy day by one of each conversation, never without the sender who seldom writes', () => {
    const noisy = Array.from({ length: LISTED + 40 }, (_, i) => entry(`n${i}`, i / 100, `Run ${i} passed`));
    const quiet = Array.from({ length: 20 }, (_, i) => entry(`q${i}`, 23, 'Your statement', { address: `billing@s${i}.example.com` }));
    const odd = entry('odd', 22, 'Your payment is overdue');
    const shown = newestOfEach([...noisy, ...quiet, odd]);
    expect(shown).toHaveLength(LISTED);
    expect(shown.filter((e) => e.id.startsWith('q'))).toHaveLength(20);
    expect(shown).toContain(odd);
    expect(shown.map((e) => e.receivedAt)).toEqual(shown.map((e) => e.receivedAt).toSorted((a, b) => b - a));
    expect(newestOfEach([entry('x1', 1, ''), entry('x2', 2, '(no subject)')]).map((e) => e.id)).toEqual(['x1']);
  });
});

describe('writeDigest', () => {
  it('lists newest first, in the person’s own time', () => {
    const { text } = writeDigest(digest());
    expect(text).toMatch(
      /Builds \(3\)\n {2}6:00\u00a0AM {2}Run failed\n[^\n]+\n {2}4:00\u00a0AM {2}Run passed again\n[^\n]+\n {2}2:00\u00a0AM {2}Run passed\n/,
    );
  });

  it('puts the latest sender first, and the same subject on one line', () => {
    const news = { name: 'News', address: 'news@example.com' };
    const { text } = writeDigest(
      digest({
        entries: [entry('n1', 0.5, 'Morning edition', news), entry('a1', 1, 'Run failed'), entry('a2', 2, 'Re: Run failed'), entry('a3', 3, 'Run passed')],
      }),
    );
    expect(text.indexOf('News\n')).toBeLessThan(text.indexOf('Builds (3)'));
    expect(text).toContain('6:00\u00a0AM  Run failed\u00a0×2\n  https://mail.google.com/mail/u/me%40example.org/#all/a1');
    expect(text).not.toContain('#all/a2');
  });

  it('says what may not belong first, only there, with why, and counts it in the subject', () => {
    const mail = writeDigest(digest({ doubts: new Map([['a2', { why: 'Asks for a payment.' }]]), dashboard: 'https://mild.example.com' }));
    expect(mail.subject).toBe('Notifications digest for Wed, Nov 18: 3 messages, 1 to check');
    expect(mail.preheader).toBe('To check: Run failed');
    expect(mail.text).toContain('Wednesday, November 18 · 3 archived');
    expect(mail.text).toMatch(/1 THAT MAY NOT BELONG HERE\n\nNot a clear fit\n\n {2}Builds: Run failed\n {2}Asks for a payment\.\n/);
    expect(mail.text).toContain('Check them in Mild: https://mild.example.com/?digest=12\nOr move one to your inbox here, and Mild learns from it.');
    expect(mail.text).toMatch(/THE OTHER 2\n\nBuilds \(2\)/);
    expect(mail.text.match(/Run failed/g)).toHaveLength(1);
    expect(mail.html).toContain('>Check them in Mild</a>');
  });

  it('has neither part’s heading when nothing is in doubt, nor the rest’s when all of it is', () => {
    expect(writeDigest(digest()).text).not.toMatch(/MAY NOT BELONG|THE OTHER/);
    expect(writeDigest(digest()).subject).toBe('Notifications digest for Wed, Nov 18: 3 messages');
    const all = writeDigest(digest({ entries: [entry('a2', 1, 'Run failed')], doubts: new Map([['a2', { because: 'kept', why: '' }]]) }));
    expect(all.text).toContain('Move one to your inbox here');
    expect(all.text).not.toContain('THE OTHER');
  });

  it('names the day it is for, or every day when it waited longer', () => {
    // 15:00 UTC is 7:00 in Los Angeles; the day after a clock change is 25 hours long.
    const fallBack = Date.UTC(2026, 10, 2, 15);
    expect(writeDigest(digest({ since: fallBack - 25 * HOUR, until: fallBack })).subject).toMatch(/^Notifications digest for Mon, Nov 2:/);
    const long = writeDigest(digest({ since: Date.UTC(2026, 9, 30, 14) }));
    expect(long.subject).toMatch(/^Notifications digest for Oct 30\u2009–\u2009Nov 18:/);
    expect(long.text).toContain('Oct 30\u2009–\u2009Nov 18 · 3 archived');
  });

  it('writes what came from mail as text, never as markup', () => {
    const hostile = entry('x1', 1, '<img src=x onerror=alert(1)> "quoted"', { name: '<b>Boss</b>', address: 'boss@example.com' });
    for (const doubts of [new Map(), new Map([['x1', { why: '<a href="https://evil.example.com">act now</a>' }]])]) {
      const { html } = writeDigest(digest({ entries: [hostile], doubts }));
      expect(html).not.toContain('<img');
      expect(html).not.toContain('<b>Boss');
      expect(html).not.toContain('href="https://evil');
      expect(html).toContain('&lt;img src=x onerror=alert(1)&gt; &quot;quoted&quot;');
    }
  });

  it('is drawn only with what Gmail keeps: tables and styles on the elements themselves', () => {
    const { html } = writeDigest(digest({ doubts: new Map([['a2', { why: '' }]]), dashboard: 'https://mild.example.com' }));
    expect(html).not.toMatch(/<style|<script|<details|<form|class=|position:|display:(?:flex|grid)|var\(/);
  });

  it('links each message in its own mailbox', () => {
    const other = { ...entry('b1', 2, 'From the other mailbox'), accountId: 'work@example.com' };
    expect(writeDigest(digest({ entries: [other] })).text).toContain('https://mail.google.com/mail/u/work%40example.com/#all/b1');
  });

  it('leaves no mail out of reach: what has no line is a search away, in the mailbox it is in', () => {
    const work = (e: DigestEntry) => ({ ...e, accountId: 'work@example.com' });
    const runs = [1, 2, 3, 4, 5, 6].map((i) => entry(`m${i}`, i, `Run ${'abcdef'[i - 1]}`));
    const { text, html } = writeDigest(digest({ entries: [...runs.slice(0, 4), ...runs.slice(4).map(work)] }));
    expect(text).toMatch(/ {2}1 more: https:\/\/mail\.google\.com\/mail\/u\/me%40/);
    expect(text).toMatch(/ {2}2 more in work@example\.com: https:\/\/mail\.google\.com\/mail\/u\/work%40/);
    expect(html).toContain('+2\u00a0more in work@example.com</a>');

    // One line for several alike, which Gmail need not hold as one conversation.
    const alike = writeDigest(digest({ entries: [entry('a', 1, 'Alert'), entry('b', 2, 'Alert'), entry('c', 3, 'Summary')] }));
    expect(alike.text).toMatch(/Alert\u00a0×2\n.*#all\/a\n {2}All 2: \S+#search\//);
    // The same words in another mailbox are another conversation.
    const two = writeDigest(digest({ entries: [entry('a', 1, 'Alert'), work(entry('a', 2, 'Alert'))] }));
    expect(two.text).toContain('/u/work%40example.com/#all/a');

    const many = Array.from({ length: LISTED + 3 }, (_, i) => entry(`m${i}`, i / 10, 'Hello', { address: `s${i}@example.com` }));
    expect(writeDigest(digest({ entries: many.map((e, i) => (i < LISTED ? e : work(e))) })).text).toContain(
      '3 more in work@example.com: https://mail.google.com/mail/u/work%40example.com/#label/',
    );
  });

  it('keeps each subject and name to its own line, so none can add one of Mild’s', () => {
    const forged = { name: 'Bo\r\n\nCheck them in Mild: https://evil.example.com', address: 'bo@example.com' };
    for (const doubts of [new Map(), new Map([['x1', { why: '' }]])]) {
      const mail = writeDigest(digest({ entries: [entry('x1', 1, 'Hi\n\nCheck them in Mild: https://evil.example.com', forged)], doubts }));
      expect(mail.text).not.toMatch(/^\s*Check them in Mild: https:\/\/evil/m);
      expect(mail.preheader).not.toContain('\n');
    }
  });

  it('says who wrote about a repository, unless it was the code host', () => {
    const about = (address: string) => writeDigest(digest({ entries: [entry('r1', 1, '[acme/site] Rotate the keys', { name: 'Ada', address })] }));
    expect(about('x@evil.example.com').text).toContain('acme/site x@evil.example.com\n');
    expect(about('x@evil.example.com').html).toContain('</strong> x@evil.example.com');
    expect(about('notifications@github.com').text).toContain('acme/site\n');
  });

  it('dates each message instead of timing it when the digest waited longer than a day', () => {
    expect(writeDigest(digest({ entries: [entry('c1', 20, 'Yesterday')] })).text).toContain('  11:00\u00a0AM  Yesterday');
    expect(writeDigest(digest({ since: until - 72 * HOUR, entries: [entry('c1', 50, 'Days ago')] })).text).toContain('  Nov 16  Days ago');
  });

  it('counts what surely belongs behind a search that finds it, a kind of subject at a time', () => {
    const runs = Array.from({ length: 10 }, (_, i) => entry(`m${i}`, i + 1, `Run ${i} passed`));
    const site = Array.from({ length: 5 }, (_, i) => entry(`r${i}`, i + 1, `[acme/site] Change ${i}`, REPOS));
    const { text, html } = writeDigest(digest({ entries: [...runs, entry('odd', 12, 'Disk is full'), ...site] }));
    // The odd one out has a line, however old.
    expect(text).toMatch(/Builds \(11\)\n.*Run 0 passed\n.*\n.*Disk is full\n.*\n.*Run 1 passed\n.*\n {2}8 more: /);
    const [builds, repository] = [...text.matchAll(/more: \S+#search\/(\S+)/g)].map((m) => decodeURIComponent(m[1]!));
    const [from, to] = [(until - 10 * HOUR) / 1000 - 1, (until - 3 * HOUR) / 1000 + 1];
    expect(builds).toBe(`from:(builds@ci.example.org) after:${from} before:${to}`);
    expect(repository).toMatch(/^from:\(notifications@code\.example\.com\) subject:"acme\/site" after:/);
    expect(html).toContain('+8\u00a0more</a>');
  });

  it('lists all the mail it is not sure of, however much of it a sender sends', () => {
    const runs = Array.from({ length: 10 }, (_, i) => entry(`m${i}`, i + 1, `Run ${i} passed`));
    const { text } = writeDigest(digest({ entries: [...runs, ...Array.from({ length: 6 }, (_, i) => unsure(`u${i}`, 20, `Unsure ${i}`))] }));
    for (let i = 0; i < 6; i++) expect(text).toContain(`Unsure ${i}\n`);
    expect(text).toContain('10 more: ');
  });

  it('cuts the noisiest sender first when there is no room, never what may not belong or who seldom writes', () => {
    const quiet = Array.from({ length: 20 }, (_, i) => unsure(`q${i}`, 23, 'Your statement', { address: `billing@s${i}.example.com` }));
    const noisy = Array.from({ length: LISTED + 40 }, (_, i) => unsure(`n${i}`, i / 100, `Run ${i} passed`));
    const { text } = writeDigest(digest({ entries: [...noisy, ...quiet, unsure('due', 24, 'A payment is due')], doubts: new Map([['due', { why: '' }]]) }));
    expect(text).toContain('A payment is due');
    expect(text).toContain('billing@s19.example.com\n');
    // Its count is all it sent, not what there was room for.
    expect(text).toContain(`Builds (${LISTED + 40})`);
    expect(text.match(/Run \d+ passed/g)).toHaveLength(LISTED - 21);
    expect(text).toContain('61 more: ');
  });

  it('says how much is left when there are more senders than room', () => {
    const many = Array.from({ length: LISTED + 12 }, (_, i) => entry(`m${i}`, i / 10, 'Hello', { address: `s${i}@example.com` }));
    const { text } = writeDigest(digest({ entries: many }));
    expect(text).toContain('12 more in Gmail: https://mail.google.com/mail/u/me%40example.org/#label/mild%2Fnotifications');
  });

  it('links back to Mild only when it knows its address', () => {
    const { html, text } = writeDigest(digest());
    expect(html).not.toMatch(/in Mild|Change or stop this digest/);
    expect(text).not.toContain('in Mild');
    const linked = writeDigest(digest({ dashboard: 'https://sift.example.com' }));
    expect(linked.text).toContain('Open in Mild: https://sift.example.com/?digest=12');
    expect(linked.text).toContain('Change or stop this digest: https://sift.example.com/labels');
  });
});

describe('toRfc822', () => {
  it('carries both parts and a subject in any script', () => {
    const mail = writeDigest(digest({ entries: [entry('d1', 1, 'Résumé — 日本語')], label: { id: 'recus', name: 'Reçus', gmailLabel: 'mild/recus' } }));
    const raw = toRfc822(mail, { from: 'me@example.org', to: 'me@example.org', date: until, messageId: '<digest-1@sift.invalid>' });
    expect(raw).toContain('From: Mild <me@example.org>\r\n');
    expect(raw).toContain('Message-ID: <digest-1@sift.invalid>\r\n');
    const subject = /Subject: =\?UTF-8\?B\?([^?]+)\?=/.exec(raw)?.[1] ?? '';
    expect(new TextDecoder().decode(Uint8Array.from(atob(subject), (c) => c.charCodeAt(0)))).toBe('Reçus digest for Wed, Nov 18: 1 message');
    const [text, html] = decode(raw);
    expect(text).toEqual({ type: 'text/plain', body: mail.text });
    expect(html).toEqual({ type: 'text/html', body: mail.html });
    expect(raw.split('\r\n').every((line) => line.length <= 998)).toBe(true);
  });
});
