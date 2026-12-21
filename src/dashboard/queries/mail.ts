import {
  type AnyColumn,
  type SQL,
  alias,
  and,
  asc,
  decisions,
  desc,
  eq,
  exists,
  feedback,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  mailBodies,
  messages,
  not,
  or,
  sql,
  readBodies,
} from '../../store/query.ts';
import type { Sql } from '../../store/sql.ts';
import { listAccounts } from '../../store/accounts.ts';
import { listLabels } from '../../store/labels.ts';
import { hashOf, openEnvelope, openPart } from '../../store/content.ts';
import { type Search, byWords, excerptOf, fileNames, foundWords, matches, mayMatch, readOf, searchOf } from '../../store/search.ts';
import { previewOf } from '../../store/kept.ts';
import { type Scope, within } from '../scope.ts';
import { Refusal } from '../../refusal.ts';
import type { MailConversation, MailFolder, MailThread, MailThreads } from '../types.ts';
import { plain, held } from '../../plain.ts';
import type { Confidential } from '../../confidential.ts';
import type { Facts } from '../../triage/facts.ts';
import { isCurrent } from '../../store/decisions.ts';

/** About a screen's worth of conversations, so a page arrives in one read and scrolling loads the next. */
const PAGE = 50;
/**
 * How many conversations whose index says they may match one search reads through, newest first, opening their text to
 * drop those that do not. Fewer than a page matched by then answers what it has, with `next` to go on from.
 */
const SEARCH_REACH = 200;

const has = (labelIds: SQL | AnyColumn, label: string) => sql<boolean>`${labelIds} @> ${JSON.stringify([label])}::jsonb`;

/** `newestAt.threadId`: where a page ended. Thread ids are Gmail's, letters and digits. */
const CURSOR = /^(\d+)\.([\w-]+)$/;

export interface ThreadQuery {
  /** A place other than the inbox to list; a search there looks through it alone. */
  folder?: MailFolder | undefined;
  label?: string | undefined;
  q?: string | undefined;
  unread?: boolean;
  before?: string | undefined;
  /** Senders, any of which wrote a message of the conversation: addresses, and domains for everyone at one. */
  from?: readonly string[];
  domain?: readonly string[];
  /** The newest message came on or after it. */
  since?: number | undefined;
  /** What `newer_than:` and `older_than:` count back from. */
  now?: number;
  /** Only the conversations of these messages: what a search of Gmail found (`findOlder`). */
  found?: readonly { accountId: string; messageId: string }[];
}

/** Spam and Trash are not looked through, as Gmail's search does not, unless it is asked to (`in:spam`). */
const junk = (labelIds: AnyColumn) => or(has(labelIds, 'SPAM'), has(labelIds, 'TRASH'))!;

/** The messages a list reads: in Spam, those in spam alone; anywhere else, none in spam or the trash. */
const among = (labelIds: AnyColumn, folder: MailFolder | undefined) =>
  folder === 'spam' ? and(has(labelIds, 'SPAM'), not(has(labelIds, 'TRASH'))) : not(junk(labelIds));

/** Where a list or search reads: as `among`, but anywhere for a search that asks for spam or the trash, outside Spam. */
const reached = (labelIds: AnyColumn, folder: MailFolder | undefined, search: Search | null) =>
  search?.junk && folder !== 'spam' ? undefined : among(labelIds, folder);

/** What one message must be for `search` to find it, but its words and where it is: its labels, when it came, its files. */
function hitBy(hit: { labelIds: AnyColumn; facts: AnyColumn; receivedAt: AnyColumn }, search: Search): SQL | undefined {
  return and(
    ...search.labels.map(({ id, not: without }) => (without ? not(has(hit.labelIds, id)) : has(hit.labelIds, id))),
    search.files === null ? undefined : sql`(${hit.facts}->>'hasAttachments')::boolean IS ${search.files ? sql`TRUE` : sql`NOT TRUE`}`,
    search.after === null ? undefined : gte(hit.receivedAt, search.after),
    search.before === null ? undefined : lt(hit.receivedAt, search.before),
  );
}

/**
 * Conversations, newest first, a page at a time: those with mail in the inbox now, or in `folder`, or, for a search or
 * what Ask made of one in the inbox, all the mail Mild keeps. A search (`q`) is words one message has in its text, its sender or its subject, all of
 * them, the last as the start of one.
 */
export async function listThreads(db: Sql, scope: Scope, query: ThreadQuery): Promise<MailThreads> {
  const search = searchOf(query.q ?? '', query.now ?? Date.now());
  const { folder } = query;
  const named = search?.label.length ? await labelsNamed(db, search.label) : null;
  if (named?.length === 0 || query.found?.length === 0) return { threads: [], next: null, found: [] };
  // Words are found in kept text, so only by reading it; the other filters are the record's.
  const reading = search !== null && search.clauses.length > 0;
  const everywhere =
    folder !== undefined ||
    search !== null ||
    query.found !== undefined ||
    (query.from ?? []).length > 0 ||
    (query.domain ?? []).length > 0 ||
    query.since !== undefined;
  const inInbox = alias(messages, 'in_inbox');
  const hit = alias(messages, 'hit');
  const threads = db
    .select({
      accountId: messages.accountId,
      threadId: messages.threadId,
      newestAt: sql<number>`max(${messages.receivedAt})`.mapWith(Number).as('newest_at'),
      newestId: sql<string>`(array_agg(${messages.id} ORDER BY ${messages.receivedAt} DESC, ${messages.id} DESC))[1]`.as('newest_id'),
      // What the row speaks for: the newest in the inbox, which keeps it there (`aboutOf`, queries/sync.ts).
      aboutId: sql<string>`coalesce(
        (array_agg(${messages.id} ORDER BY ${messages.receivedAt} DESC, ${messages.id} DESC) FILTER (WHERE ${has(messages.labelIds, 'INBOX')}))[1],
        (array_agg(${messages.id} ORDER BY ${messages.receivedAt} DESC, ${messages.id} DESC))[1]
      )`.as('about_id'),
      unread: sql<boolean>`bool_or(${has(messages.labelIds, 'UNREAD')})`.as('unread'),
      inInbox: sql<boolean>`bool_or(${has(messages.labelIds, 'INBOX')})`.as('in_inbox'),
      sent: sql<boolean>`bool_and(${has(messages.labelIds, 'SENT')})`.as('sent'),
      wrote: sql<boolean>`bool_or(${has(messages.labelIds, 'SENT')})`.as('wrote'),
    })
    .from(messages)
    .where(
      and(
        within(scope, messages.accountId),
        isNull(messages.goneAt),
        everywhere
          ? reached(messages.labelIds, folder, search)
          : exists(
              db
                .select({ one: sql`1` })
                .from(inInbox)
                .where(and(eq(inInbox.accountId, messages.accountId), eq(inInbox.threadId, messages.threadId), has(inInbox.labelIds, 'INBOX'))),
            ),
        search
          ? exists(
              db
                .select({ one: sql`1` })
                .from(hit)
                .leftJoin(mailBodies, and(eq(mailBodies.accountId, hit.accountId), eq(mailBodies.messageId, hit.id)))
                .where(
                  and(
                    eq(hit.accountId, messages.accountId),
                    eq(hit.threadId, messages.threadId),
                    reached(hit.labelIds, folder, search),
                    hitBy(hit, search),
                    byWords(search) ? isNotNull(mailBodies.messageId) : undefined,
                    mayMatch(db, mailBodies.search, mailBodies.searchVersion, search),
                  ),
                ),
            )
          : undefined,
        query.found
          ? exists(
              db
                .select({ one: sql`1` })
                .from(hit)
                .where(
                  and(
                    eq(hit.accountId, messages.accountId),
                    eq(hit.threadId, messages.threadId),
                    or(
                      ...[...Map.groupBy(query.found, (f) => f.accountId)].map(([accountId, found]) =>
                        and(
                          eq(hit.accountId, accountId),
                          inArray(
                            hit.id,
                            found.map((f) => f.messageId),
                          ),
                        ),
                      ),
                    ),
                  ),
                ),
            )
          : undefined,
      ),
    )
    .groupBy(messages.accountId, messages.threadId)
    .as('threads');
  // The reader's answer about it, where they gave one, beats what Mild decided.
  const answered = sql`${feedback.id} IS NOT NULL`;
  const labelId = sql<string | null>`CASE WHEN ${answered} THEN ${feedback.labelId} ELSE ${decisions.labelId} END`;
  const disposition = sql<string | null>`CASE WHEN ${answered} THEN ${feedback.disposition} ELSE ${decisions.disposition} END`;
  const cursor = query.before === undefined ? null : CURSOR.exec(query.before);
  const senders = [
    ...(query.from ?? []).map((a) => [hashOf(db, a), 'sender'] as const),
    ...(query.domain ?? []).map((d) => [hashOf(db, d), 'domain'] as const),
  ];
  const sent = alias(messages, 'sent');
  const rows = await db
    .select({
      accountId: threads.accountId,
      threadId: threads.threadId,
      newestAt: threads.newestAt,
      newestId: threads.newestId,
      unread: threads.unread,
      inInbox: threads.inInbox,
      sent: threads.sent,
      aboutId: threads.aboutId,
      decisionId: decisions.id,
      answered: sql<boolean>`${answered}`,
      disposition,
      block: decisions.block,
      digest: decisions.digest,
      labelId,
      stage: decisions.stage,
      confidence: decisions.confidence,
    })
    .from(threads)
    .leftJoin(
      decisions,
      and(eq(decisions.accountId, threads.accountId), eq(decisions.messageId, threads.aboutId), isCurrent(db, threads.accountId, threads.aboutId)),
    )
    .leftJoin(feedback, eq(feedback.decisionId, decisions.id))
    .where(
      and(
        cursor ? or(lt(threads.newestAt, Number(cursor[1])), and(eq(threads.newestAt, Number(cursor[1])), lt(threads.threadId, cursor[2]!))) : undefined,
        query.label ? sql`${labelId} = ${query.label}` : undefined,
        named ? inArray(labelId, named) : undefined,
        folder === 'archived' ? and(eq(threads.inInbox, false), eq(threads.sent, false)) : undefined,
        folder === 'sent' ? eq(threads.wrote, true) : undefined,
        query.unread ? eq(threads.unread, true) : undefined,
        query.since === undefined ? undefined : gte(threads.newestAt, query.since),
        senders.length > 0
          ? exists(
              db
                .select({ one: sql`1` })
                .from(sent)
                .where(
                  and(
                    eq(sent.accountId, threads.accountId),
                    eq(sent.threadId, threads.threadId),
                    or(...senders.map(([hash, by]) => eq(by === 'sender' ? sent.senderHash : sent.domainHash, hash))),
                  ),
                ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(threads.newestAt), desc(threads.threadId))
    .limit((reading ? SEARCH_REACH : PAGE) + 1);

  const scanned = rows.slice(0, reading ? SEARCH_REACH : PAGE);
  const matched = search && reading ? await confirmed(db, scope, scanned, search, folder) : scanned.map((r) => ({ ...r, excerpt: null }));
  const shown = matched.slice(0, PAGE);
  const last = matched.length > PAGE ? shown.at(-1) : rows.length > scanned.length ? scanned.at(-1) : undefined;
  const inThreads = await threadMessages(
    db,
    scope,
    shown.map((r) => [r.accountId, r.threadId] as const),
  );

  const names = new Map((await listLabels(db)).map((l) => [l.id, l.name] as const));
  const mine = new Set((await listAccounts(db)).map((a) => a.id));
  const previews = await previewsOf(
    db,
    scope,
    shown.map((r) => [r.accountId, r.newestId] as const),
  );
  return {
    threads: shown.map((r): MailThread => {
      const all = inThreads.get(`${r.accountId}\n${r.threadId}`) ?? [];
      const newest = all.at(-1)!;
      const who = new Map<string, { name: string; address: string | null }>();
      for (const m of all) {
        const address = plain(m.fromAddress);
        if (mine.has(address)) who.set('', { name: 'me', address: null });
        else if (!who.has(address)) who.set(address, { name: plain(m.fromName) ?? address, address });
      }
      return {
        accountId: r.accountId,
        threadId: r.threadId,
        subject: newest.subject,
        from: newest.fromAddress,
        who: held([...who.values()]),
        messageIds: all.map((m) => m.messageId),
        unread: r.unread,
        files: all.some((m) => m.files),
        newestAt: r.newestAt,
        place: folder === 'spam' ? 'spam' : r.inInbox ? 'inbox' : r.sent ? 'sent' : 'archived',
        preview: previews.get(`${r.accountId}\n${r.newestId}`) ?? null,
        excerpt: held(r.excerpt),
        thinks:
          r.decisionId === null
            ? null
            : {
                decisionId: r.decisionId,
                messageId: r.aboutId,
                disposition: r.answered ? r.disposition! : r.block ? 'block' : r.digest ? 'digest' : r.disposition!,
                labelId: r.labelId,
                labelName: (r.labelId && names.get(r.labelId)) ?? null,
                stage: r.stage!,
                confidence: r.answered ? null : r.confidence,
              },
      };
    }),
    next: last ? `${last.newestAt}.${last.threadId}` : null,
    found: search ? foundWords(search) : [],
  };
}

/** The ids of Mild's labels `label:` names, as Gmail reads a name: case aside, a space or `/` as `-`. */
async function labelsNamed(db: Sql, names: readonly string[]): Promise<string[]> {
  const key = (name: string) => name.toLowerCase().replace(/[\s/]+/g, '-');
  const wanted = new Set(names.map(key));
  return (await listLabels(db)).filter((l) => wanted.has(key(l.name))).map((l) => l.id);
}

/**
 * The conversations of `rows`, in order, one of whose messages has every word of `search`: the messages the index lets
 * through are opened and their words read, a page and one at a time, until more than a page match. Each with where the
 * newest of them was found in its text (`excerptOf`).
 */
async function confirmed<R extends { accountId: string; threadId: string }>(
  db: Sql,
  scope: Scope,
  rows: readonly R[],
  search: Search,
  folder: MailFolder | undefined,
): Promise<(R & { excerpt: string | null })[]> {
  const found: (R & { excerpt: string | null })[] = [];
  for (let start = 0; start < rows.length && found.length <= PAGE; start += PAGE + 1) {
    const batch = rows.slice(start, start + PAGE + 1);
    const wanted = new Set(batch.map((r) => `${r.accountId}\n${r.threadId}`));
    const candidates = await db
      .select({
        accountId: messages.accountId,
        threadId: messages.threadId,
        id: messages.id,
        headers: messages.headers,
        text: mailBodies.bodyText,
        attachments: mailBodies.attachments,
      })
      .from(messages)
      .leftJoin(mailBodies, and(eq(mailBodies.accountId, messages.accountId), eq(mailBodies.messageId, messages.id)))
      .where(
        and(
          within(scope, messages.accountId),
          inArray(messages.threadId, [...new Set(batch.map((r) => r.threadId))]),
          reached(messages.labelIds, folder, search),
          hitBy(messages, search),
          byWords(search) ? isNotNull(mailBodies.messageId) : undefined,
          mayMatch(db, mailBodies.search, mailBodies.searchVersion, search),
        ),
      )
      .orderBy(desc(messages.receivedAt), desc(messages.id));
    const matched = new Map<string, string | null>();
    for (const c of candidates) {
      const key = `${c.accountId}\n${c.threadId}`;
      if (!wanted.has(key) || matched.has(key)) continue;
      const envelope = plain(openEnvelope(db, c.accountId, c.id, { headers: c.headers }));
      const files = plain(openPart(db, c.accountId, c.id, 'attachments', c.attachments));
      const text = plain(openPart(db, c.accountId, c.id, 'text', c.text)) ?? '';
      const read = readOf({
        ...envelope,
        to: [...envelope.to, ...envelope.cc],
        text,
        files: fileNames(files === null ? null : (JSON.parse(files) as { name: string; cid?: string }[])),
      });
      if (matches(read, search)) matched.set(key, excerptOf(text, search));
    }
    for (const r of batch) {
      const excerpt = matched.get(`${r.accountId}\n${r.threadId}`);
      if (excerpt !== undefined) found.push({ ...r, excerpt });
    }
  }
  return found;
}

/** The recorded messages of these conversations, oldest first, by `account\nthread`. */
async function threadMessages(db: Sql, scope: Scope, threads: readonly (readonly [string, string])[]) {
  const wanted = new Set(threads.map(([account, thread]) => `${account}\n${thread}`));
  const byThread = new Map<string, ReturnType<typeof open>[]>();
  if (wanted.size === 0) return byThread;
  const open = (r: { accountId: string; id: string; headers: string; receivedAt: number; labelIds: string[]; facts: Facts }) => ({
    messageId: r.id,
    receivedAt: r.receivedAt,
    unread: r.labelIds.includes('UNREAD'),
    inbox: r.labelIds.includes('INBOX'),
    files: r.facts.hasAttachments === true,
    ...openEnvelope(db, r.accountId, r.id, { headers: r.headers }),
  });
  const rows = await db
    .select({
      accountId: messages.accountId,
      threadId: messages.threadId,
      id: messages.id,
      headers: messages.headers,
      receivedAt: messages.receivedAt,
      labelIds: messages.labelIds,
      facts: messages.facts,
    })
    .from(messages)
    .where(and(within(scope, messages.accountId), isNull(messages.goneAt), inArray(messages.threadId, [...new Set(threads.map(([, thread]) => thread))])))
    .orderBy(asc(messages.receivedAt), asc(messages.id));
  for (const r of rows) {
    const key = `${r.accountId}\n${r.threadId}`;
    if (!wanted.has(key)) continue;
    byThread.set(key, [...(byThread.get(key) ?? []), open(r)]);
  }
  return byThread;
}

/** The start of each message's text, on one line: Inbox's whole copy, or else the copy kept while it waits on the reader. */
export async function previewsOf(db: Sql, scope: Scope, wanted: readonly (readonly [string, string])[]) {
  const previews = new Map<string, Confidential>();
  if (wanted.length === 0) return previews;
  const ids = [...new Set(wanted.map(([, id]) => id))];
  const keys = new Set(wanted.map(([account, id]) => `${account}\n${id}`));
  const read = await db
    .select({ accountId: readBodies.accountId, messageId: readBodies.messageId, text: readBodies.bodyText, preview: sql<string | null>`NULL` })
    .from(readBodies)
    .where(and(within(scope, readBodies.accountId), inArray(readBodies.messageId, ids)));
  // Inbox's copy has its preview sealed beside the text, but for text kept before there were previews, until the pass gives it one.
  const kept = await db
    .select({
      accountId: mailBodies.accountId,
      messageId: mailBodies.messageId,
      text: sql<string | null>`CASE WHEN ${mailBodies.preview} IS NULL THEN ${mailBodies.bodyText} END`,
      preview: mailBodies.preview,
    })
    .from(mailBodies)
    .where(and(within(scope, mailBodies.accountId), inArray(mailBodies.messageId, ids)));
  for (const r of [...read, ...kept]) {
    const key = `${r.accountId}\n${r.messageId}`;
    if (!keys.has(key)) continue;
    previews.set(
      key,
      r.preview === null
        ? held(previewOf(plain(openPart(db, r.accountId, r.messageId, 'text', r.text) ?? '')))
        : held(previewOf(plain(openPart(db, r.accountId, r.messageId, 'preview', r.preview))!)),
    );
  }
  return previews;
}

/**
 * Which of the scope's mailboxes holds the conversation with Gmail's id `threadId`, or null when none does. Like a
 * message's (`mailboxOf`, queries/messages.ts), two mailboxes could hold the same id: then the request must name one.
 */
async function threadMailbox(db: Sql, scope: Scope, threadId: string, account: string): Promise<string | null> {
  const found = await db
    .selectDistinct({ accountId: messages.accountId })
    .from(messages)
    .where(and(within(scope, messages.accountId), eq(messages.threadId, threadId), account ? eq(messages.accountId, account) : undefined));
  if (found.length > 1) throw new Refusal('More than one of your mailboxes has a conversation with that id; say which.');
  return found[0]?.accountId ?? null;
}

/**
 * One conversation's recorded messages, oldest first, in whichever of the scope's mailboxes holds it (`account`, where the
 * caller knows), or null when none does.
 */
export async function conversation(db: Sql, scope: Scope, threadId: string, account = ''): Promise<MailConversation | null> {
  const accountId = await threadMailbox(db, scope, threadId, account);
  if (accountId === null) return null;
  const listed = (await threadMessages(db, scope, [[accountId, threadId]])).get(`${accountId}\n${threadId}`) ?? [];
  if (listed.length === 0) return null;
  const previews = await previewsOf(
    db,
    scope,
    listed.map((m) => [accountId, m.messageId] as const),
  );
  return {
    accountId,
    threadId,
    inbox: listed.some((m) => m.inbox),
    messages: listed.map((m) => ({
      messageId: m.messageId,
      fromAddress: m.fromAddress,
      fromName: m.fromName,
      receivedAt: m.receivedAt,
      unread: m.unread,
      files: m.files,
      preview: previews.get(`${accountId}\n${m.messageId}`) ?? null,
    })),
  };
}
