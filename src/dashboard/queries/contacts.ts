import {
  and,
  asc,
  count,
  correspondents,
  decisions,
  desc,
  eq,
  feedback,
  inArray,
  isNull,
  labels,
  mailboxes,
  max,
  messages,
  notInArray,
  or,
  sql,
} from '../../store/query.ts';
import type { Sql } from '../../store/sql.ts';
import { hashOf, openEnvelope } from '../../store/content.ts';
import { contactOf } from '../../store/senders.ts';
import { type Given, givenBy, isSharedDomain } from '../../triage/standing.ts';
import { type Scope, within } from '../scope.ts';
import type { AddressSuggestion, ContactPage, NextMail, RuleSummary, Subdomains } from '../types.ts';
import { startsEach } from './addresses.ts';
import { listRuleSummaries } from './rules.ts';
import { plain } from '../../plain.ts';
import { wordsOf } from '../../store/search.ts';
import { isCurrent, ofMessage } from '../../store/decisions.ts';
import { DAY_MS } from '../../time.ts';

type Rule = Pick<RuleSummary, 'id' | 'match' | 'kind' | 'labelId' | 'labelName' | 'disposition' | 'when' | 'except' | 'markRead' | 'unsubscribe'>;

/** A rule for all of someone's mail, not some of it (under one name, say). */
const forAll = (rule: Rule) => Object.keys(rule.match).length === 1;

/** The one address or domain a rule for all their mail names, when it names only one. */
const named = (rule: Rule): { from: string } | { fromDomain: string } | null => {
  if (!forAll(rule)) return null;
  const [from, ...others] = plain(rule.match.from ?? []);
  if (from !== undefined && others.length === 0) return { from };
  const [domain, ...more] = plain(rule.match.fromDomain ?? []);
  return domain !== undefined && more.length === 0 ? { fromDomain: domain } : null;
};

/** A rule for exactly them, and nobody else. */
export const forExactly = (rule: Rule, who: { address: string } | { domain: string }) => {
  const one = named(rule);
  return one !== null && ('address' in who ? 'from' in one && one.from === who.address : 'fromDomain' in one && one.fromDomain === who.domain);
};

/** The standing their own rule for exactly them gives them (`givenBy`, src/triage/standing.ts). */
export const givenOf = (rule: Rule | null): Given | null =>
  rule && rule.kind !== 'when-label' ? givenBy({ ...rule, more: rule.when !== null || rule.except.length > 0 || rule.markRead || rule.unsubscribe }) : null;

/** What their current decisions say, one kind (a label, or none) at a time: how many, the newest, and what the newest of them does. */
export interface Kind {
  labelId: string | null;
  labelName: string | null;
  messages: number;
  lastAt: number;
  does: string;
}

/**
 * What their next message gets. A rule for all their mail says it. Otherwise their mail does, as it stands now, the
 * reader's answers included: what most of it is when it is of several kinds (`usually`), else what the newest is.
 */
export const nextOf = (rule: Rule | null, kinds: readonly Kind[]): NextMail => {
  if (rule !== null && rule.kind !== 'when-label')
    return { labelId: rule.labelId, labelName: rule.labelName, disposition: rule.disposition ?? 'keep', usually: false, ruleId: rule.id };
  const labelled = kinds.filter((k) => k.labelId !== null).toSorted((a, b) => b.messages - a.messages || b.lastAt - a.lastAt);
  const [most] = labelled;
  if (most && labelled.length > 1) return { labelId: most.labelId, labelName: most.labelName, disposition: most.does, usually: true, ruleId: null };
  const [newest] = kinds.toSorted((a, b) => b.lastAt - a.lastAt);
  return newest
    ? { labelId: newest.labelId, labelName: newest.labelName, disposition: newest.does, usually: false, ruleId: null }
    : { labelId: null, labelName: null, disposition: 'review', usually: false, ruleId: null };
};

/**
 * Each sender's (or domain's, by `column`) mail by what its current decision says, or the reader's answer to it, which
 * beats the decision, for the hashes given. A label since removed is left out: their history has it, but no mail is given it again.
 */
async function kindsOf(
  db: Sql,
  scope: Scope,
  column: typeof messages.senderHash | typeof messages.domainHash,
  hashes: readonly string[],
): Promise<Map<string, Kind[]>> {
  if (hashes.length === 0) return new Map();
  const answered = sql`${feedback.id} IS NOT NULL`;
  const labelId = sql<string | null>`CASE WHEN ${answered} THEN ${feedback.labelId} ELSE ${decisions.labelId} END`;
  const does = sql`CASE WHEN ${answered} THEN ${feedback.disposition} WHEN ${decisions.block} THEN 'block' WHEN ${decisions.digest} THEN 'digest' ELSE ${decisions.disposition} END`;
  const rows = await db
    .select({
      hash: sql<string>`${column}`,
      labelId,
      labelName: labels.name,
      messages: count(),
      lastAt: max(messages.receivedAt),
      does: sql<string>`(array_agg(${does} ORDER BY ${messages.receivedAt} DESC, ${decisions.id} DESC))[1]`,
    })
    .from(decisions)
    .innerJoin(messages, ofMessage)
    .leftJoin(feedback, eq(feedback.decisionId, decisions.id))
    .leftJoin(labels, eq(labels.id, labelId))
    .where(and(within(scope, decisions.accountId), inArray(column, [...hashes]), or(isNull(labelId), isNull(labels.removedAt)), isCurrent(db)))
    .groupBy(column, labelId, labels.name);
  const kinds = new Map<string, Kind[]>();
  for (const { hash, lastAt, ...kind } of rows) kinds.set(hash, [...(kinds.get(hash) ?? []), { ...kind, lastAt: lastAt ?? 0 }]);
  return kinds;
}

interface ContactFilter {
  /** The starts of words of their name or address, as `startsEach` holds them. Reads the newest message of everyone the rest of the filter leaves. */
  search?: string;
  standing?: Given;
  know?: 'new' | 'mutual' | 'one-way';
  limit: number;
  offset: number;
}

const MONTH_MS = 30 * DAY_MS;

/** The person's own addresses, hashed: mail from one is theirs, not a contact's. */
const ownHashes = async (db: Sql) =>
  (await db.select({ id: mailboxes.id, aliases: mailboxes.aliases }).from(mailboxes)).flatMap((m) => [m.id, ...m.aliases].map((a) => hashOf(db, a)));

const notOwn = (own: readonly string[]) => (own.length > 0 ? notInArray(messages.senderHash, [...own]) : undefined);

type Opened = ReturnType<typeof openEnvelope<{ headers: string }>>;

/** The newest message of each sender (or domain, by `column`), which is where their name and address are. */
async function envelopesOf(
  db: Sql,
  scope: Scope,
  some: readonly { hash: string; lastAt: number }[],
  column: typeof messages.senderHash | typeof messages.domainHash = messages.senderHash,
): Promise<Map<string, Opened>> {
  const opened = new Map<string, Opened>();
  if (some.length === 0) return opened;
  const newest = new Map(some.map((p) => [p.hash, p.lastAt]));
  const rows = await db
    .select({ hash: sql<string>`${column}`, accountId: messages.accountId, id: messages.id, headers: messages.headers, receivedAt: messages.receivedAt })
    .from(messages)
    .where(and(within(scope, messages.accountId), inArray(column, [...newest.keys()]), inArray(messages.receivedAt, [...new Set(newest.values())])));
  for (const row of rows)
    if (!opened.has(row.hash) && newest.get(row.hash) === row.receivedAt)
      opened.set(row.hash, openEnvelope(db, row.accountId, row.id, { headers: row.headers }));
  return opened;
}

/** A rule names few of a company's subdomains; past this many, the ones with least mail are only counted. */
const MOST_SUBDOMAINS = 12;

/**
 * The domains under `domains` the person has mail from, the most mail first: a rule for a domain takes in none of them
 * unless it names them. Domains are kept only as keyed hashes, so one message of every domain is opened to find them.
 */
export async function subdomainsOf(db: Sql, scope: Scope, domains: readonly string[]): Promise<Subdomains> {
  const parents = domains.filter((d) => !isSharedDomain(d)).map((d) => `.${d}`);
  if (parents.length === 0 || scope.accounts.length === 0) return { domains: [], more: 0 };
  const seen = await db
    .select({ hash: messages.domainHash, messages: count(), lastAt: sql<number>`max(${messages.receivedAt})`.mapWith(Number) })
    .from(messages)
    .where(and(within(scope, messages.accountId), notOwn(await ownHashes(db))))
    .groupBy(messages.domainHash)
    .orderBy(desc(count()), asc(messages.domainHash));
  const opened = await envelopesOf(db, scope, seen, messages.domainHash);
  const under = seen.flatMap(({ hash, messages: many }) => {
    const domain = opened.get(hash)?.fromDomain;
    return domain !== undefined && parents.some((parent) => plain(domain).endsWith(parent)) ? [{ domain, messages: many }] : [];
  });
  return { domains: under.slice(0, MOST_SUBDOMAINS), more: Math.max(0, under.length - MOST_SUBDOMAINS) };
}

/** Whether every word typed starts a word of the sender's name or address. */
const isWho = (typed: readonly string[], who: Opened) => startsEach(typed, wordsOf(`${plain(who.fromName) ?? ''} ${plain(who.fromAddress)}`));

/** Senders are opened this many at a time, newest first, until enough match. */
const OPENED_AT_ONCE = 200;

/**
 * Whom to suggest as a rule's sender is typed: everyone the person has mail from, newest first, each word typed the
 * start of a word of whose name or address. The address book (`suggestAddresses`) leaves out mail sent in bulk, which
 * is most of what rules are for.
 */
export async function suggestSenders(db: Sql, scope: Scope, typed: string, most: number): Promise<AddressSuggestion[]> {
  const words = wordsOf(typed);
  if (words.length === 0 || scope.accounts.length === 0) return [];
  const lastAt = sql<number>`max(${messages.receivedAt})`.mapWith(Number);
  const senders = await db
    .select({ hash: messages.senderHash, lastAt })
    .from(messages)
    .where(and(within(scope, messages.accountId), notOwn(await ownHashes(db))))
    .groupBy(messages.senderHash)
    .orderBy(desc(lastAt), asc(messages.senderHash));
  const found: AddressSuggestion[] = [];
  for (let at = 0; at < senders.length && found.length < most; at += OPENED_AT_ONCE) {
    const some = senders.slice(at, at + OPENED_AT_ONCE);
    const opened = await envelopesOf(db, scope, some);
    for (const { hash } of some) {
      const who = opened.get(hash);
      if (who && isWho(words, who)) found.push({ address: who.fromAddress, name: who.fromName });
    }
  }
  return found.slice(0, most);
}

/**
 * Everyone the person has mail from in the scope's mailboxes, newest first, with what Mild does with their next mail,
 * where they stand and how they and the person know each other. Senders are found only by keyed hash, so a rule is
 * matched to them by hashing what it names, and a name or address is read only for the page shown, or for everyone
 * when searching. Mail the person sent from Mild, which is recorded too, is theirs and not a contact's.
 */
export async function listContacts(db: Sql, scope: Scope, filter: ContactFilter, now: number): Promise<ContactPage> {
  if (scope.accounts.length === 0) return { total: 0, rows: [] };
  const senders = await db
    .select({
      hash: messages.senderHash,
      domain: max(messages.domainHash),
      messages: count(),
      lastAt: max(messages.receivedAt),
      recent: sql<number>`count(*) FILTER (WHERE ${messages.receivedAt} >= ${now - MONTH_MS})`.mapWith(Number),
    })
    .from(messages)
    .where(and(within(scope, messages.accountId), notOwn(await ownHashes(db))))
    .groupBy(messages.senderHash)
    .orderBy(desc(max(messages.receivedAt)), asc(messages.senderHash));
  const written = new Map(
    (
      await db
        .select({ hash: correspondents.addressHash, yes: sql<boolean | null>`bool_or(${correspondents.userHasWritten})` })
        .from(correspondents)
        .where(within(scope, correspondents.accountId))
        .groupBy(correspondents.addressHash)
    ).map((r) => [r.hash, r.yes] as const),
  );
  const rules = (await listRuleSummaries(db, scope, now)).map((rule) => {
    const one = named(rule);
    return {
      rule,
      from: new Set(plain(rule.match.from ?? []).map((a) => hashOf(db, a))),
      domains: new Set(plain(rule.match.fromDomain ?? []).map((d) => hashOf(db, d))),
      exactly: one && 'from' in one ? hashOf(db, one.from) : null,
    };
  });

  const people = senders
    .map((s) => {
      const about = rules.filter((r) => r.from.has(s.hash) || (s.domain !== null && r.domains.has(s.domain)));
      const exactly = about.find((r) => r.exactly === s.hash)?.rule ?? null;
      const rule = exactly ?? about.find((r) => forAll(r.rule))?.rule ?? null;
      return {
        ...s,
        lastAt: s.lastAt ?? 0,
        rule,
        rules: about.length,
        given: givenOf(exactly),
        contact: contactOf(s.messages, written.get(s.hash) ?? null),
      };
    })
    .filter((p) => (filter.standing === undefined || p.given === filter.standing) && (filter.know === undefined || p.contact === filter.know));

  const words = wordsOf(filter.search ?? '');
  let total = people.length;
  let shown = people.slice(filter.offset, filter.offset + filter.limit);
  let read: Map<string, Opened>;
  if (filter.search?.trim()) {
    read = await envelopesOf(db, scope, people);
    const found = people.filter((p) => {
      const envelope = read.get(p.hash);
      return envelope !== undefined && words.length > 0 && isWho(words, envelope);
    });
    total = found.length;
    shown = found.slice(filter.offset, filter.offset + filter.limit);
  } else read = await envelopesOf(db, scope, shown);

  const kinds = await kindsOf(
    db,
    scope,
    messages.senderHash,
    shown.map((p) => p.hash),
  );
  return {
    total,
    rows: shown.flatMap((p) => {
      const envelope = read.get(p.hash);
      if (!envelope) return [];
      return [
        {
          address: envelope.fromAddress,
          name: envelope.fromName,
          contact: p.contact,
          given: p.given,
          rules: p.rules,
          next: nextOf(p.rule, kinds.get(p.hash) ?? []),
          recent: p.recent,
          lastSeenAt: p.lastAt,
        },
      ];
    }),
  };
}
