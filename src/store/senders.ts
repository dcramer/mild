import {
  alias,
  and,
  asc,
  correspondents,
  count,
  countDistinct,
  decisions,
  desc,
  eq,
  feedback,
  inArray,
  isNotNull,
  isNull,
  max,
  messages,
  min,
  notExists,
  or,
  rules,
  sql,
} from './query.ts';
import type { Sql } from './sql.ts';
import { hashOf, hashCorrespondent, newestOfGroup, openNewest } from './content.ts';
import { parseListId } from '../triage/features.ts';
import type { FoundSender } from '../prompts/rule-draft.ts';
import { type Standing, givenBy, isSharedDomain, standingOf } from '../triage/standing.ts';
import { labelNames } from './labels.ts';
import { listRules } from './rules.ts';
import { plain } from '../plain.ts';
import type { CONTACTS } from './states.ts';
import { isCurrent, ofMessage } from './decisions.ts';
import { LEAVE_IN_INBOX, SURE } from '../triage/types.ts';
import { DAY_MS } from '../time.ts';

const CORRESPONDENT_TTL_MS = 7 * DAY_MS;

/**
 * The cached answer to "has the owner written to this address", or undefined if unknown or stale. A yes never goes stale,
 * but one that may rest on automatic replies alone is unknown to a caller that will `ask` Gmail again.
 */
export async function cachedCorrespondent(
  db: Sql,
  accountId: string,
  address: string,
  now: number = Date.now(),
  { ask = false }: { ask?: boolean } = {},
): Promise<boolean | undefined> {
  const [row] = await db
    .select({ userHasWritten: correspondents.userHasWritten, byHand: correspondents.byHand, checkedAt: correspondents.checkedAt })
    .from(correspondents)
    .where(and(eq(correspondents.accountId, accountId), eq(correspondents.addressHash, hashOf(db, address))));
  if (!row) return undefined;
  if (row.userHasWritten) return ask && !row.byHand ? undefined : true;
  return now - row.checkedAt < CORRESPONDENT_TTL_MS ? false : undefined;
}

export async function rememberCorrespondent(db: Sql, accountId: string, address: string, userHasWritten: boolean, now: number = Date.now()): Promise<void> {
  await db
    .insert(correspondents)
    .values({ accountId, ...hashCorrespondent(db, address), userHasWritten, byHand: true, checkedAt: now })
    .onConflictDoUpdate({
      target: [correspondents.userId, correspondents.accountId, correspondents.addressHash],
      set: { userHasWritten: sql`excluded.user_has_written`, byHand: true, checkedAt: sql`excluded.checked_at` },
    });
}

/** How the owner and a sender know each other (`CONTACTS`). Null for everyone else. */
type Contact = (typeof CONTACTS)[number];

/** Messages from someone never written to before they count as one-way. */
const ONE_WAY_AFTER = 5;

export function contactOf(messages: number, userHasWritten: boolean | null): Contact | null {
  if (userHasWritten) return 'mutual';
  if (messages <= 1) return 'new';
  return messages >= ONE_WAY_AFTER && userHasWritten === false ? 'one-way' : null;
}

/** `contactOf` for many senders at once, over all of `accounts`, keyed by address. */
export async function contacts(db: Sql, accounts: readonly string[], addresses: readonly string[]): Promise<Map<string, Contact | null>> {
  if (addresses.length === 0 || accounts.length === 0) return new Map();
  const hashes = [...new Set(addresses.map((a) => hashOf(db, a)))];
  const seen = new Map<string, number>(
    (
      await db
        .select({ hash: messages.senderHash, n: count() })
        .from(messages)
        .where(and(inArray(messages.accountId, [...accounts]), inArray(messages.senderHash, hashes)))
        .groupBy(messages.senderHash)
    ).map((r) => [r.hash, r.n] as const),
  );
  const written = new Map<string, boolean | null>(
    (
      await db
        .select({ hash: correspondents.addressHash, yes: sql<boolean | null>`bool_or(${correspondents.userHasWritten})` })
        .from(correspondents)
        .where(and(inArray(correspondents.accountId, [...accounts]), inArray(correspondents.addressHash, hashes)))
        .groupBy(correspondents.addressHash)
    ).map((r) => [r.hash, r.yes] as const),
  );
  return new Map(
    addresses.map((address) => {
      const hash = hashOf(db, address);
      return [address, contactOf(seen.get(hash) ?? 0, written.get(hash) ?? null)] as const;
    }),
  );
}

/** What Mild knows about a sender, or about everyone at a domain. */
export interface SenderFacts {
  messages: number;
  firstSeenAt: number | null;
  lastSeenAt: number | null;
  /** Messages in the last 30 days. */
  recent: number;
  /** For a domain: how many addresses have written from it. */
  senders: number;
  /** What their mail currently is, by label id, most first. */
  labels: { id: string; messages: number }[];
  /**
   * What the owner said their mail is, by an answer or a rule, by label id, most first. Unlike `labels`, no
   * model's guess: what the model is shown of a sender's history, so an early guess is not handed back to it as fact.
   */
  answered: { id: string; messages: number }[];
  /**
   * How many of their messages the owner answered for, by their last answer to each, and of those, how many they kept in
   * the inbox and how many under each label they moved out of it. Mail Mild left there unsure, without asking, counts as kept.
   */
  moved: { answers: number; kept: number; labels: { id: string; messages: number }[] };
  /** Share of the mail the owner labelled that got the commonest label. Null with fewer than three labelled. */
  consistency: number | null;
  /** The owner's answers about their mail: Mild right, Mild wrong. */
  answers: { right: number; wrong: number };
  /** Whether the owner has written to them (for a domain: to anyone there). Null if not checked. */
  userHasWritten: boolean | null;
  contact: Contact | null;
  standing: Standing;
  why: string;
}

const MONTH_MS = 30 * DAY_MS;

async function facts(db: Sql, accounts: readonly string[], who: { address: string } | { domain: string }, now: number): Promise<SenderFacts> {
  const column = 'address' in who ? messages.senderHash : messages.domainHash;
  const value = 'address' in who ? who.address : who.domain;
  const hash = hashOf(db, value);
  const [seen] = (await db
    .select({
      n: count(),
      first: min(messages.receivedAt),
      last: max(messages.receivedAt),
      recent: sql<number>`count(*) FILTER (WHERE ${messages.receivedAt} >= ${now - MONTH_MS})`.mapWith(Number),
      senders: countDistinct(messages.senderHash),
    })
    .from(messages)
    .where(and(inArray(messages.accountId, [...accounts]), eq(column, hash)))) as [
    { n: number; first: number | null; last: number | null; recent: number; senders: number },
  ];
  const labels = (await db
    .select({ id: decisions.labelId, messages: count() })
    .from(decisions)
    .innerJoin(messages, ofMessage)
    .where(and(inArray(decisions.accountId, [...accounts]), eq(column, hash), isNotNull(decisions.labelId), isCurrent(db)))
    .groupBy(decisions.labelId)
    .orderBy(desc(count()), asc(decisions.labelId))) as SenderFacts['labels'];
  // An answer that changed what Mild did is a decision of the rules stage, as a rule's is; any other stands on Mild's own
  // decision and may name another label. A rule Mild made by itself, blocking a sender, is not the owner's word.
  const theirs = sql<string>`coalesce(${feedback.labelId}, ${decisions.labelId})`;
  const answered = await db
    .select({ id: theirs, messages: count() })
    .from(decisions)
    .innerJoin(messages, ofMessage)
    .leftJoin(feedback, eq(feedback.decisionId, decisions.id))
    .leftJoin(rules, eq(rules.id, decisions.ruleId))
    .where(
      and(
        inArray(decisions.accountId, [...accounts]),
        eq(column, hash),
        isCurrent(db),
        isNotNull(theirs),
        or(isNotNull(feedback.id), and(eq(decisions.stage, 'rules'), sql`coalesce(${rules.source}, 'user') <> 'learned'`)),
      ),
    )
    .groupBy(theirs)
    .orderBy(desc(count()), asc(theirs));
  // What the owner last said of each of this sender's messages: an earlier answer they changed does not count.
  const last = db
    .select({ decisionId: max(feedback.decisionId).as('last_answered') })
    .from(feedback)
    .innerJoin(decisions, eq(decisions.id, feedback.decisionId))
    .innerJoin(messages, ofMessage)
    .where(and(inArray(feedback.accountId, [...accounts]), eq(column, hash)))
    .groupBy(messages.accountId, messages.id)
    .as('last');
  const said = await db
    .select({ labelId: feedback.labelId, disposition: feedback.disposition, messages: count() })
    .from(feedback)
    .innerJoin(last, eq(last.decisionId, feedback.decisionId))
    .groupBy(feedback.labelId, feedback.disposition);
  // Mail Mild left in the inbox unsure of it, and did not ask about: left out, a sender whose mail is mixed would look like
  // one whose mail the owner always moves.
  const [unasked] = (await db
    .select({ messages: count() })
    .from(decisions)
    .innerJoin(messages, ofMessage)
    .where(
      and(
        inArray(decisions.accountId, [...accounts]),
        eq(column, hash),
        eq(decisions.labelId, LEAVE_IN_INBOX),
        eq(decisions.stage, 'model'),
        eq(decisions.disposition, 'keep'),
        isNull(decisions.ruleId),
        sql`coalesce(${decisions.confidence}, 0) < ${SURE}`,
        isCurrent(db),
        notExists(
          db
            .select({ one: sql`1` })
            .from(feedback)
            .where(eq(feedback.decisionId, decisions.id)),
        ),
      ),
    )) as [{ messages: number }];
  const sum = (rows: typeof said) => rows.reduce((n, r) => n + r.messages, 0);
  const out = new Map<string, number>();
  for (const r of said) if (r.labelId && r.disposition !== 'keep') out.set(r.labelId, (out.get(r.labelId) ?? 0) + r.messages);
  const moved = {
    answers: sum(said) + unasked.messages,
    kept: sum(said.filter((r) => r.disposition === 'keep')) + unasked.messages,
    labels: [...out].map(([id, n]) => ({ id, messages: n })).toSorted((x, y) => y.messages - x.messages || x.id.localeCompare(y.id)),
  };
  const [answers] = (await db
    .select({
      right: sql<number>`count(*) FILTER (WHERE ${feedback.verdict} = 'right')`.mapWith(Number),
      wrong: sql<number>`count(*) FILTER (WHERE ${feedback.verdict} = 'wrong')`.mapWith(Number),
    })
    .from(feedback)
    .innerJoin(decisions, eq(decisions.id, feedback.decisionId))
    .innerJoin(messages, ofMessage)
    .where(and(inArray(feedback.accountId, [...accounts]), eq(column, hash)))) as [{ right: number; wrong: number }];
  const [written] = await db
    .select({ yes: sql<boolean | null>`bool_or(${correspondents.userHasWritten})` })
    .from(correspondents)
    .where(and(inArray(correspondents.accountId, [...accounts]), eq('address' in who ? correspondents.addressHash : correspondents.domainHash, hash)));
  const userHasWritten = written?.yes ?? null;

  // Only a rule for exactly this sender or domain that decides by itself says how the owner regards them.
  // A rule naming them among others is about all of those senders, not how the owner regards this one.
  const only = (values: readonly string[] | undefined) => (values?.length === 1 ? values[0] : undefined);
  const rule = (await listRules(db)).find((r) => {
    const keys = Object.keys(r.match);
    return (
      keys.length === 1 &&
      r.whenLabel === undefined &&
      r.when === undefined &&
      ('address' in who ? only(r.match.from) === value : only(r.match.fromDomain) === value)
    );
  });
  const given = rule ? givenBy({ ...rule, more: Boolean(rule.except?.length || rule.markRead || rule.subscription === 'unsubscribe') }) : null;
  const labelled = answered.reduce((sum, l) => sum + l.messages, 0);
  const consistency = labelled >= 3 ? (answered[0]?.messages ?? 0) / labelled : null;
  return {
    messages: seen.n,
    firstSeenAt: seen.first,
    lastSeenAt: seen.last,
    recent: seen.recent,
    senders: seen.senders,
    labels,
    answered,
    moved,
    consistency,
    answers,
    userHasWritten,
    contact: contactOf(seen.n, userHasWritten),
    ...standingOf({ userHasWritten, given, messages: seen.n, consistency }),
  };
}

/** What `accounts` hold of a sender's mail, together. */
export async function senderFacts(db: Sql, accounts: readonly string[], address: string, now: number = Date.now()): Promise<SenderFacts> {
  return await facts(db, accounts, { address }, now);
}

/** Null for a domain anyone can get an address at, which says nothing about its senders. */
export async function domainFacts(db: Sql, accounts: readonly string[], domain: string, now: number = Date.now()): Promise<SenderFacts | null> {
  return isSharedDomain(domain) ? null : await facts(db, accounts, { domain }, now);
}

const sent = alias(messages, 'sent');

/**
 * Everyone Mild has recorded mail from in a mailbox, with their newest mail's name, list and subject and
 * the label their newest labelled mail got. Senders are found only by keyed hash, so this reads one record
 * of each and the caller searches it.
 */
export async function senderDirectory(db: Sql, accounts: readonly string[]): Promise<FoundSender[]> {
  const names = await labelNames(db);
  const rows = await db
    .select({
      newest: newestOfGroup(),
      n: count(),
      label: sql<string | null>`${db
        .select({ id: decisions.labelId })
        .from(decisions)
        .innerJoin(sent, and(eq(sent.accountId, decisions.accountId), eq(sent.id, decisions.messageId)))
        .where(and(inArray(sent.accountId, [...accounts]), eq(sent.senderHash, messages.senderHash), isNotNull(decisions.labelId)))
        .orderBy(desc(decisions.id))
        .limit(1)}`,
    })
    .from(messages)
    .where(inArray(messages.accountId, [...accounts]))
    .groupBy(messages.senderHash)
    .orderBy(desc(count()), asc(messages.senderHash));
  return rows.map((r) => {
    const newest = plain(openNewest(db, r.newest));
    return {
      address: newest.fromAddress,
      name: newest.fromName,
      listId: parseListId(newest.headers['list-id']),
      messages: r.n,
      label: r.label === null ? null : (names.get(r.label) ?? null),
      subject: newest.subject,
    };
  });
}
