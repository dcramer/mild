import type { Sql } from '../src/store/sql.ts';
import { beforeEach, describe, expect, it } from 'vitest';
import { undo } from '../src/actions/executor.ts';
import type { Mailbox } from '../src/actions/mailbox.ts';
import { checkRuleFilters, removeRuleFilter, retryRuleFilters, writeRuleFilter } from '../src/actions/rule-filters.ts';
import { FILTER_CHECK_MINUTES, checkFiltersWhenDue, filtersDue } from '../src/work/filters.ts';
import { connectGmail, fakeGoogle, openUserDb, raw, unmarked } from './fixtures.ts';
import type { FakeGmail } from './google.ts';
import { getRuleFilter, ruleFilterStatus } from '../src/store/filters.ts';
import { updateLabel } from '../src/store/labels.ts';
import { addRule, editRule, removeRule, setRule } from '../src/store/rules.ts';
import { filterFor } from '../src/triage/filter.ts';
import type { Rule } from '../src/triage/rule.ts';
import { validateFilter } from '../src/actions/filters.ts';
import { ACCOUNT, SAMPLE_LABELS } from './helpers.ts';
import { RATE_LIMITED, type GmailMethod } from './google.ts';

const rule = (overrides: Partial<Rule> = {}): Rule => ({
  id: 'r1',
  match: { from: ['news@example.com'] },
  labelId: 'newsletter',
  ...overrides,
});
const verdict = (candidate: Rule, others: Rule[] = []) => filterFor(candidate, SAMPLE_LABELS, [candidate, ...others]);
const reason = (candidate: Rule, others: Rule[] = []) => {
  const v = verdict(candidate, others);
  return v.possible ? null : v.reason;
};

describe('whether a rule can be a Gmail filter', () => {
  it('turns a sender rule into a filter that labels and, where the label archives, skips the inbox', () => {
    expect(verdict(rule())).toMatchObject({
      possible: true,
      plan: { criteria: { from: 'news@example.com' }, gmailLabel: 'mild/newsletters', archive: true },
    });
    expect(verdict(rule({ labelId: 'personal' }))).toMatchObject({ possible: true, plan: { gmailLabel: 'mild/personal', archive: false }, differs: [] });
    expect(verdict(rule({ disposition: 'keep' }))).toMatchObject({ possible: true, plan: { gmailLabel: 'mild/newsletters', archive: false } });
  });

  it('turns a rule that only archives into a filter that only skips the inbox', () => {
    const archive: Rule = { id: 'a', match: { from: ['notifications@example.com'] }, disposition: 'archive' };
    const v = verdict(archive);
    expect(v).toMatchObject({ possible: true, plan: { criteria: { from: 'notifications@example.com' }, archive: true } });
    expect(v.possible && v.plan).not.toHaveProperty('gmailLabel');
    expect(reason({ ...archive, disposition: 'keep' })).toMatch(/Gmail does anyway/);
    const inbox = { id: 'everything_else', name: 'Leave in inbox', description: '', disposition: 'keep' as const };
    const leave = rule({ labelId: 'everything_else' });
    expect(filterFor(leave, [...SAMPLE_LABELS, inbox], [leave])).toMatchObject({ possible: false, reason: expect.stringMatching(/Gmail does anyway/) });
    expect(reason({ ...archive, disposition: 'spam' })).toMatch(/spam/);
  });

  it('writes a domain, a recipient and subject words as Gmail matches them, and says where that differs', () => {
    const v = verdict(rule({ match: { fromDomain: ['Example.com'], to: ['Me@example.org'], subjectContains: [' weekly digest '] }, labelId: 'personal' }));
    expect(v).toMatchObject({ possible: true, plan: { criteria: { from: '@example.com', to: 'me@example.org', subject: '"weekly digest"' } } });
    expect(v.possible && v.differs).toHaveLength(2);
  });

  it('writes several values of a condition as alternatives Gmail accepts, an address and a domain together', () => {
    const v = verdict(
      rule({ match: { from: ['news@example.com'], fromDomain: ['Example.org'], subjectContains: ['receipt', 'invoice'] }, labelId: 'personal' }),
    );
    expect(v).toMatchObject({ possible: true, plan: { criteria: { from: 'news@example.com OR @example.org', subject: '"receipt" OR "invoice"' } } });
    expect(v.possible && validateFilter({ criteria: v.plan.criteria, action: { removeLabelIds: ['INBOX'] } })).toEqual([]);
    // Either sender could be one a narrower rule keeps.
    const keep: Rule = { id: 'k', match: { from: ['billing@example.org'] }, disposition: 'keep' };
    expect(reason(rule({ match: { fromDomain: ['example.com', 'example.org'] } }), [keep])).toMatch(/Another rule/);
    expect(reason(rule({ match: { fromDomain: ['example.com', 'example.net'] } }), [keep])).toBeNull();
  });

  it('refuses what Gmail cannot do or Mild will not let a filter do', () => {
    expect(reason(rule({ labelId: 'phishing' }))).toMatch(/spam/);
    expect(reason(rule({ disposition: 'spam' }))).toMatch(/spam/);
    expect(reason(rule({ markRead: true }))).toMatch(/marks mail read/);
    // A filter would archive the mail before Mild sees it, so it would never be listed in the digest.
    const digesting = SAMPLE_LABELS.map((l) => (l.id === 'newsletter' ? { ...l, digest: true } : l));
    expect(filterFor(rule(), digesting, [rule()])).toMatchObject({ possible: false, reason: expect.stringMatching(/daily digest/) });
    expect(filterFor(rule({ disposition: 'archive' }), digesting, [rule({ disposition: 'archive' })])).toMatchObject({ possible: true });
    expect(reason(rule({ match: { listId: ['news.example.com'] } }))).toMatch(/mailing list/);
    expect(reason(rule({ match: { from: ['news@example.com'], fromName: ['News'] } }))).toMatch(/name/);
    expect(reason(rule({ match: { fromDomain: ['example.com'], fromNameContains: ['bot'] } }))).toMatch(/name/);
    expect(reason(rule({ except: [{ subjectContains: ['invoice'] }] }))).toMatch(/exceptions/);
    expect(reason(rule({ labelId: 'no-such-label' }))).toMatch(/label has been removed/);
    expect(reason(rule({ match: { from: ['news@example.com'], facts: { unsubscribe: 'one-click' } } }))).toBe(
      'It asks what Mild found in the message, which Gmail filters cannot see.',
    );
  });

  it('holds back a filter that would get to mail a narrower rule on a fact keeps', () => {
    const replies: Rule = { id: 'r2', match: { from: ['news@example.com'], facts: { isReply: true } }, labelId: 'personal' };
    expect(reason(rule(), [replies])).toMatch(/Another rule \(from news@example.com, is a reply\)/);
  });

  it('refuses a rule that is judged, not matched', () => {
    expect(reason({ id: 'r', match: { from: ['news@example.com'] }, whenLabel: 'newsletter' })).toMatch(/once Mild has said what the mail is/);
    expect(reason(rule({ when: 'it is an auction notice' }))).toMatch(/plain language/);
    expect(verdict(rule()).possible).toBe(true);
  });

  it('refuses a rule Mild learned when it would hide mail, since a filter cannot spare people the user writes to', () => {
    expect(reason(rule({ learned: true }))).toMatch(/learned/);
    expect(verdict(rule({ learned: true, labelId: 'personal' })).possible).toBe(true);
  });

  it('refuses values that would change the meaning of a Gmail search', () => {
    for (const match of [
      { from: ['a@example.com OR b@example.com'] },
      { from: ['{a@example.com b@example.com}'] },
      { fromDomain: ['example.com) OR (from:example.org'] },
      { to: ['me@example.org has:attachment'] },
      { subjectContains: ['offer" OR "invoice'] },
      { from: ['a@example.com', 'b@example.com OR c@example.com'] },
    ]) {
      expect(reason(rule({ match }))).toMatch(/safely/);
    }
  });

  it('refuses a rule another rule could overrule, because Gmail would run the filter regardless', () => {
    const domain = rule({ id: 'domain', match: { fromDomain: ['example.com'] } });
    const billing = rule({ id: 'billing', match: { from: ['billing@example.com'] }, labelId: 'transactional' });
    // The narrower keep rule wins in Mild, so the broad archive cannot go ahead of it; the keep rule itself can.
    expect(reason(domain, [billing])).toMatch(/Another rule \(from billing@example.com\)/);
    expect(verdict(billing, [domain]).possible).toBe(true);

    // A broader rule never wins, even one that keeps mail; of two as narrow, the one that keeps mail does.
    const keepAll = rule({ id: 'keep', match: { to: ['me@example.org'] }, labelId: 'personal' });
    expect(verdict(rule(), [keepAll]).possible).toBe(true);
    const keepSame = rule({ id: 'same', labelId: 'personal' });
    expect(reason(rule(), [keepSame])).toMatch(/Another rule/);
    expect(verdict(keepSame, [rule()]).possible).toBe(true);
    // One that keeps a domain's mail loses to a narrower archive, unless Mild wrote it.
    const keepDomain = rule({ id: 'keep', match: { fromDomain: ['example.com'] }, labelId: 'personal' });
    expect(reason(keepDomain, [rule()])).toMatch(/Another rule/);
    expect(verdict(keepDomain, [rule({ learned: true })]).possible).toBe(true);

    // A rule for the same sender that is judged can say "not this one".
    expect(reason(rule(), [{ id: 'soft', match: rule().match, whenLabel: 'marketing' }])).toMatch(/Another rule/);

    // Rules that cannot match the same mail, agree, or name a removed label are no obstacle.
    const elsewhere = rule({ id: 'other', match: { from: ['ada@example.org'] }, labelId: 'personal' });
    const agrees = rule({ id: 'agrees', match: { fromDomain: ['example.com'] } });
    const dead = rule({ id: 'dead', match: { fromDomain: ['example.com'] }, labelId: 'no-such-label' });
    expect(verdict(rule(), [elsewhere, agrees, dead]).possible).toBe(true);
    const inWork = rule({ id: 'work', match: { ...rule().match, mailbox: 'work@example.net' }, labelId: 'personal' });
    expect(reason(rule(), [inWork])).toMatch(/Another rule/);
    expect(verdict(rule({ match: { ...rule().match, mailbox: ACCOUNT } }), [inWork]).possible).toBe(true);
  });
});

const fake = fakeGoogle();

let db: Sql;
let mailbox: Mailbox;
let box: FakeGmail;
let clock: number;
const deps = () => ({ db, mailbox, now: () => clock });
const actions = async () =>
  (await raw(db).all<{ type: string; status: string; payload: string }>('SELECT type, status, message_id, payload FROM actions ORDER BY id')).map((r) => ({
    ...r,
    payload: JSON.parse(unmarked(r.payload)),
  }));
/** Gmail cannot be reached for the next call of `method`, the client's own tries again included. */
const unreachable = (method: GmailMethod) => box.fail(method, 'network', 'network', 'network');
const thrown = async (work: Promise<unknown>) =>
  (await work.then(
    () => null,
    (error: unknown) => error,
  )) as Error;

beforeEach(async () => {
  db = await openUserDb(ACCOUNT);
  ({ mailbox, gmail: box } = connectGmail(fake.google));
  clock = 1000;
});

describe("a rule's Gmail filter", () => {
  it('is created through the audit log, read back, and recorded on the rule', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    await writeRuleFilter(deps(), id, ACCOUNT);

    const news = box.labelId('mild/newsletters');
    expect(box.filters).toEqual([
      { id: expect.any(String), criteria: { from: 'news@example.com' }, action: { addLabelIds: [news], removeLabelIds: ['INBOX'] } },
    ]);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: box.filters[0]!.id, state: 'active', checkedAt: 1000 });
    expect(await actions()).toEqual([
      {
        type: 'filter',
        status: 'done',
        message_id: null,
        payload: {
          add: [],
          remove: [],
          filter: { ruleId: id, criteria: { from: 'news@example.com' }, action: { addLabelIds: [news], removeLabelIds: ['INBOX'] } },
        },
      },
    ]);
    await expect(undo(deps(), 1)).rejects.toThrow(/not undone/);
  });

  it('is refused, with nothing sent to Gmail, for a rule that cannot be one', async () => {
    const id = await addRule(db, { match: { from: ['scam@example.com'] }, labelId: 'phishing' }, 'user');
    await expect(writeRuleFilter(deps(), id, ACCOUNT)).rejects.toThrow('Gmail filters cannot mark mail as spam.');
    await expect(writeRuleFilter(deps(), 'r-missing', ACCOUNT)).rejects.toThrow(/no longer exists/);
    const replies = await addRule(db, { match: { from: ['news@example.com'], facts: { isReply: false } }, labelId: 'newsletter' }, 'user');
    await expect(writeRuleFilter(deps(), replies, ACCOUNT)).rejects.toThrow('It asks what Mild found in the message, which Gmail filters cannot see.');
    expect(box.filters).toEqual([]);
    expect(box.asked('users.settings.filters.create')).toEqual([]);
    expect(await actions()).toEqual([]);
  });

  it('takes over a filter the account already has that does the same, and replaces its own when asked again', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    const news = box.label('mild/newsletters');
    box.filters.push({ id: 'theirs', criteria: { from: 'News@Example.com' }, action: { addLabelIds: [news], removeLabelIds: ['INBOX'] } });
    await writeRuleFilter(deps(), id, ACCOUNT);
    expect(box.filters.map((f) => f.id)).toEqual(['theirs']);
    expect((await getRuleFilter(db, id, ACCOUNT))?.filterId).toBe('theirs');

    await writeRuleFilter(deps(), id, ACCOUNT);
    expect(box.filters).toHaveLength(1);
    expect((await getRuleFilter(db, id, ACCOUNT))?.filterId).toBe(box.filters[0]!.id);
    expect((await actions()).map((a) => `${a.type} ${a.status}`)).toEqual(['filter done', 'unfilter done', 'filter done']);
  });

  it('asks Gmail at once whether a call that errored went through', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    box.fail('users.settings.filters.create', 'lost');
    await writeRuleFilter(deps(), id, ACCOUNT);
    expect(box.filters).toHaveLength(1);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: box.filters[0]!.id, state: 'active' });
    expect((await actions()).map((a) => `${a.type} ${a.status}`)).toEqual(['filter done']);

    box.fail('users.settings.filters.delete', 'lost', 'lost', 'lost');
    expect(await removeRuleFilter(deps(), id, ACCOUNT)).toBe(true);
    expect(box.filters).toEqual([]);
    expect((await actions()).map((a) => `${a.type} ${a.status}`)).toEqual(['filter done', 'unfilter done']);
  });

  it('records a call that errored and did not go through as failed, with its error', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    box.fail('users.settings.filters.create', 'network');
    const error = await thrown(writeRuleFilter(deps(), id, ACCOUNT));
    expect(error).toBeInstanceOf(Error);
    expect(await raw(db).all('SELECT type, status, error FROM actions')).toEqual([{ type: 'filter', status: 'failed', error: error.message }]);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: null, state: null });
  });

  it('is recorded as failed, and left off its rule, when Gmail does not list the filter it said it made', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    box.fail('users.settings.filters.create', 'unchanged');
    await expect(writeRuleFilter(deps(), id, ACCOUNT)).rejects.toThrow('Gmail did not keep the filter.');
    expect(await raw(db).all('SELECT type, status, error FROM actions')).toEqual([
      { type: 'filter', status: 'failed', error: 'the filter was not there when read back' },
    ]);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: null, state: null });
  });

  it('stays on its rule, recorded as failed, when Gmail still lists it after taking it out', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    await writeRuleFilter(deps(), id, ACCOUNT);
    const kept = box.filters[0]!.id;
    box.fail('users.settings.filters.delete', 'unchanged');
    await expect(removeRuleFilter(deps(), id, ACCOUNT)).rejects.toThrow('Gmail still has the filter.');
    expect(await raw(db).all('SELECT type, status, error FROM actions ORDER BY id')).toEqual([
      { type: 'filter', status: 'done', error: null },
      { type: 'unfilter', status: 'failed', error: 'the filter was still there when read back' },
    ]);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: kept, state: 'active' });
  });

  it("is refused, with nothing sent, once the account has Gmail's 1,000, unless it takes over one of them", async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    const news = box.label('mild/newsletters');
    box.filters = Array.from({ length: 1000 }, (_, n) => ({
      id: `theirs-${n}`,
      criteria: { from: `sender${n}@example.org` },
      action: { removeLabelIds: ['INBOX'] },
    }));
    await expect(writeRuleFilter(deps(), id, ACCOUNT)).rejects.toThrow('Gmail allows 1,000 filters and this account already has that many.');
    expect(box.filters).toHaveLength(1000);
    expect(box.asked('users.settings.filters.create')).toEqual([]);
    expect(await actions()).toEqual([]);

    box.filters[999] = { id: 'same', criteria: { from: 'news@example.com' }, action: { addLabelIds: [news], removeLabelIds: ['INBOX'] } };
    await writeRuleFilter(deps(), id, ACCOUNT);
    expect((await getRuleFilter(db, id, ACCOUNT))?.filterId).toBe('same');
  });

  it('is asked for again when Gmail did not take it, three times and no more', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    box.fail('users.settings.filters.create', 'network', 'network', 'network');
    await expect(writeRuleFilter(deps(), id, ACCOUNT)).rejects.toThrow();
    for (let i = 0; i < 3; i++) await retryRuleFilters(deps(), ACCOUNT);
    expect(await raw(db).all('SELECT status FROM actions')).toEqual([{ status: 'failed' }, { status: 'failed' }, { status: 'failed' }]);
    await retryRuleFilters(deps(), ACCOUNT);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: null });

    const other = await addRule(db, { match: { from: ['shop@example.com'] }, labelId: 'newsletter' }, 'user');
    box.fail('users.settings.filters.create', 'network');
    await expect(writeRuleFilter(deps(), other, ACCOUNT)).rejects.toThrow();
    await retryRuleFilters(deps(), ACCOUNT);
    expect((await getRuleFilter(db, other, ACCOUNT))?.filterId).not.toBeNull();
  });

  it('is only in the mailbox its rule is for, and taken out of the others once the rule is for one', async () => {
    const WORK = 'work@example.net';
    db = await openUserDb(ACCOUNT, WORK);
    const work = connectGmail(fake.google, WORK);
    const there = { db, mailbox: work.mailbox, now: () => clock };
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    await writeRuleFilter(deps(), id, ACCOUNT);
    await writeRuleFilter(there, id, WORK);

    await editRule(db, id, { from: ['news@example.com'], mailbox: ACCOUNT }, { labelId: 'newsletter' });
    await checkRuleFilters(deps(), ACCOUNT, true);
    await checkRuleFilters(there, WORK, true);
    await retryRuleFilters(there, WORK);
    expect(box.filters).toHaveLength(1);
    expect(work.gmail.filters).toEqual([]);
    expect((await ruleFilterStatus(db)).get(id)).toMatchObject({ state: 'active' });
    await expect(writeRuleFilter(there, id, WORK)).rejects.toThrow('It is for another mailbox.');
  });

  it('is written to a mailbox connected after it was made, once, while Mild is on', async () => {
    const WORK = 'work@example.net';
    db = await openUserDb(ACCOUNT, WORK);
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    await writeRuleFilter(deps(), id, ACCOUNT);
    const work = connectGmail(fake.google, WORK);
    const there = { db, mailbox: work.mailbox, now: () => clock };
    expect(await filtersDue(db, WORK, false, clock)).toBe(false);
    expect(await filtersDue(db, WORK, true, clock)).toBe(true);

    await retryRuleFilters(there, WORK);
    expect(work.gmail.filters).toMatchObject([{ criteria: { from: 'news@example.com' } }]);
    expect((await getRuleFilter(db, id, WORK))?.filterId).toBe(work.gmail.filters[0]!.id);

    // Deleted there in Gmail, it is not written again: that mailbox's record says what became of it.
    work.gmail.filters = [];
    await checkRuleFilters(there, WORK, true);
    await retryRuleFilters(there, WORK);
    expect(work.gmail.filters).toEqual([]);
  });

  describe('made in Gmail when reading it back failed', () => {
    let id: string;
    beforeEach(async () => {
      id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
      // Reading back fails, and so does asking again at once.
      box.failLater('users.settings.filters.list', 1, RATE_LIMITED, RATE_LIMITED);
      await expect(writeRuleFilter(deps(), id, ACCOUNT)).rejects.toMatchObject({ status: 403 });
      expect(box.filters).toHaveLength(1);
      expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: null });
    });

    it('is found and taken out when its rule is', async () => {
      expect(await removeRuleFilter(deps(), id, ACCOUNT)).toBe(true);
      expect(box.filters).toEqual([]);
      expect((await actions()).map((a) => `${a.type} ${a.status}`)).toEqual(['filter done', 'unfilter done']);
    });

    it('is put on its rule by the next check', async () => {
      expect(await checkRuleFilters(deps(), ACCOUNT, false)).toEqual({ gone: 0, changed: 0, outdated: 0 });
      expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: box.filters[0]!.id, state: 'active' });
      expect((await actions()).map((a) => `${a.type} ${a.status}`)).toEqual(['filter done']);
    });

    it('is taken out by the next check once its rule is gone, or says something else', async () => {
      await removeRule(db, id);
      expect(await checkRuleFilters(deps(), ACCOUNT, false)).toBeNull();
      expect(box.filters).toEqual([]);
      expect((await actions()).map((a) => `${a.type} ${a.status}`)).toEqual(['filter done', 'unfilter done']);
    });

    it('stays open while Gmail cannot be reached, and is settled once it can', async () => {
      unreachable('users.settings.filters.list');
      await expect(removeRuleFilter(deps(), id, ACCOUNT)).rejects.toThrow();
      expect((await actions()).map((a) => `${a.type} ${a.status}`)).toEqual(['filter unknown']);
      await setRule(db, { from: ['news@example.com'] }, { labelId: 'personal' }, 'user');
      await checkRuleFilters(deps(), ACCOUNT, false);
      expect(box.filters).toEqual([]);
      expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: null });
    });
  });

  it('is removed through the audit log, and removing one already deleted in Gmail succeeds', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    await writeRuleFilter(deps(), id, ACCOUNT);
    expect(await removeRuleFilter(deps(), id, ACCOUNT)).toBe(true);
    expect(box.filters).toEqual([]);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: null, state: null });
    expect(await removeRuleFilter(deps(), id, ACCOUNT)).toBe(false);

    await writeRuleFilter(deps(), id, ACCOUNT);
    box.filters = [];
    expect(await removeRuleFilter(deps(), id, ACCOUNT)).toBe(true);
    expect((await actions()).map((a) => `${a.type} ${a.status}`)).toEqual(['filter done', 'unfilter done', 'filter done', 'unfilter done']);
  });

  it('tells the dashboard the filter it would write, and when it last wrote or took one out', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    expect((await ruleFilterStatus(db)).get(id)).toMatchObject({
      plan: { criteria: { from: 'news@example.com' }, gmailLabel: 'mild/newsletters', archive: true },
      history: [],
    });
    await writeRuleFilter(deps(), id, ACCOUNT);
    expect((await ruleFilterStatus(db)).get(id)?.history).toEqual([{ type: 'filter', status: 'done', error: null, at: clock, mailbox: ACCOUNT }]);
    box.fail('users.settings.filters.delete', RATE_LIMITED);
    box.fail('users.settings.filters.list', RATE_LIMITED);
    const error = await thrown(removeRuleFilter(deps(), id, ACCOUNT));
    expect(error).toMatchObject({ status: 403 });
    expect((await ruleFilterStatus(db)).get(id)?.history.at(-1)).toMatchObject({ type: 'unfilter', status: 'unknown', error: error.message });
  });

  it('keeps the rule marked as a filter when Gmail could not be reached to remove it', async () => {
    const id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    await writeRuleFilter(deps(), id, ACCOUNT);
    unreachable('users.settings.filters.delete');
    unreachable('users.settings.filters.list');
    await expect(removeRuleFilter(deps(), id, ACCOUNT)).rejects.toThrow();
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ state: 'active' });
    expect((await actions()).at(-1)).toMatchObject({ type: 'unfilter', status: 'unknown' });
  });
});

describe('checking filters against Gmail', () => {
  let id: string;
  beforeEach(async () => {
    id = await addRule(db, { match: { from: ['news@example.com'] }, labelId: 'newsletter' }, 'user');
    await writeRuleFilter(deps(), id, ACCOUNT);
    clock = 2000;
  });

  it('does not ask Gmail when no rule has a filter', async () => {
    await removeRuleFilter(deps(), id, ACCOUNT);
    const asked = box.requests.length;
    expect(await checkRuleFilters(deps(), ACCOUNT, true)).toBeNull();
    expect(box.requests.slice(asked)).toEqual([]);
  });

  it('confirms a filter that is still as written', async () => {
    expect(await checkRuleFilters(deps(), ACCOUNT, false)).toEqual({ gone: 0, changed: 0, outdated: 0 });
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ state: 'active', checkedAt: 2000 });
    expect((await ruleFilterStatus(db)).get(id)).toMatchObject({ state: 'active', possible: true, checkedAt: 2000 });
  });

  it('notices one the user deleted in Gmail and does not put it back', async () => {
    box.filters = [];
    expect(await checkRuleFilters(deps(), ACCOUNT, true)).toEqual({ gone: 1, changed: 0, outdated: 0 });
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: null, state: 'gone' });
    expect(await checkRuleFilters(deps(), ACCOUNT, true)).toBeNull();
    expect(box.filters).toEqual([]);
  });

  it('notices one the user edited in Gmail, leaves it alone, and sees it put back', async () => {
    box.filters[0]!.criteria.subject = 'digest';
    expect(await checkRuleFilters(deps(), ACCOUNT, true)).toEqual({ gone: 0, changed: 1, outdated: 0 });
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: box.filters[0]!.id, state: 'changed' });
    // Reported once, not on every check.
    expect(await checkRuleFilters(deps(), ACCOUNT, true)).toEqual({ gone: 0, changed: 0, outdated: 0 });
    expect(box.filters[0]!.criteria).toEqual({ from: 'news@example.com', subject: 'digest' });

    delete box.filters[0]!.criteria.subject;
    await checkRuleFilters(deps(), ACCOUNT, true);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ state: 'active' });
  });

  it('replaces a filter whose rule now says something else, or only marks it while Mild is off', async () => {
    await setRule(db, { from: ['news@example.com'] }, { labelId: 'personal' }, 'user');
    expect(await checkRuleFilters(deps(), ACCOUNT, false)).toEqual({ gone: 0, changed: 0, outdated: 1 });
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ state: 'outdated' });
    expect(box.filters[0]!.action.removeLabelIds).toEqual(['INBOX']);

    await checkRuleFilters(deps(), ACCOUNT, true);
    expect(box.filters).toEqual([{ id: expect.any(String), criteria: { from: 'news@example.com' }, action: { addLabelIds: [box.labelId('mild/personal')] } }]);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: box.filters[0]!.id, state: 'active' });
  });

  it('removes a filter whose rule can no longer be one, such as when its label starts marking spam', async () => {
    await updateLabel(db, 'newsletter', { disposition: 'spam' });
    expect(await checkRuleFilters(deps(), ACCOUNT, true)).toEqual({ gone: 0, changed: 0, outdated: 1 });
    expect(box.filters).toEqual([]);
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ filterId: null, state: 'outdated' });
    expect((await ruleFilterStatus(db)).get(id)).toMatchObject({ state: 'outdated', possible: false, reason: 'Gmail filters cannot mark mail as spam.' });
  });

  it('removes a filter when a later rule could overrule it', async () => {
    await addRule(db, { match: { from: ['news@example.com'], subjectContains: ['invoice'] }, labelId: 'transactional' }, 'user');
    await checkRuleFilters(deps(), ACCOUNT, true);
    expect(box.filters).toEqual([]);
  });

  it('runs at most once every few minutes per account', async () => {
    box.filters = [];
    expect(await checkFiltersWhenDue(deps(), ACCOUNT, false)).toEqual({ gone: 1, changed: 0, outdated: 0 });
    await writeRuleFilter(deps(), id, ACCOUNT);
    box.filters = [];
    clock += FILTER_CHECK_MINUTES * 60_000 - 1;
    expect(await checkFiltersWhenDue(deps(), ACCOUNT, false)).toBeNull();
    expect(await getRuleFilter(db, id, ACCOUNT)).toMatchObject({ state: 'active' });
    clock += 1;
    expect(await checkFiltersWhenDue(deps(), ACCOUNT, false)).toEqual({ gone: 1, changed: 0, outdated: 0 });
  });
});
