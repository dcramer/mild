import { and, eq, inArray, messages } from '../store/query.ts';
import type { Sql } from '../store/sql.ts';
import type { GmailApi, RawMessage } from '../gmail/api.ts';
import { NOT_MAIL, type PullResult, pullChanges, toFacts } from '../gmail/sync.ts';
import { type Text, keepText, recordKept } from '../store/kept.ts';
import { textOf } from './bodies.ts';
import { preferences } from '../store/preferences.ts';
import { learnFromGmail, userChanges } from '../learn/gmail.ts';
import { type Account, lastSyncedAt, setSendAs } from '../store/accounts.ts';
import { isOwnDigest, knownDigests } from '../store/digests.ts';
import { followLabels, recordGone, recordSync, recordSynced, requeueArrived } from '../store/messages.ts';
import type { MessageFacts } from '../triage/types.ts';
import { windowStart } from '../mail-window.ts';
import { DAY_MS } from '../time.ts';
import { reportError } from '../telemetry.ts';
import { type Ephemeral, memoryEphemeral } from '../ephemeral/ephemeral.ts';

/**
 * Fetched messages are recorded this many at a time, so a sync cut short keeps what it fetched and the
 * next fetches only the rest. 50 metadata reads are 1,000 quota units; 50 whole reads, with Inbox on, 3,000.
 */
const CHUNK = 50;
/**
 * How long before the last sync began a message history did not list as added may say it arrived and still be
 * taken as new: Gmail's arrival time and its history are not in step. Older mail put back in the inbox is not new.
 */
const LATE = 60 * 60_000;
/**
 * How many reads that gave no new inbox mail one sync makes before it leaves the rest to the next: Gmail's history can name
 * thousands of messages it no longer has, and what follows a sync (deciding mail, the person's drafts) waits on it. A minute's
 * worth is half the mailbox's quota with Inbox on.
 */
const SPARE_READS = 50;
/** How far syncs from one cursor got, kept as long as Gmail keeps the history after it, about a week. */
const PROGRESS_MS = 8 * DAY_MS;
/** Syncs that go on longer than this without reaching the end of the history are reported: nothing else says a mailbox is not keeping up. */
const LATE_SYNC_MS = 60 * 60_000;

interface Progress {
  /** When the first sync that did not finish began. */
  since: number;
  reported?: true;
  /** What was read and could not be recorded, each with how many label changes history held for it then: one more, and it is read again. */
  passed: Record<string, number>;
}

export interface SyncReport {
  mode: PullResult['mode'];
  /** Messages recorded for the first time, oldest first. */
  added: MessageFacts[];
  /** Arrivals that had already left the inbox, been deleted, had no usable sender, or were Mild's own digests. */
  skipped: number;
  /** Mail that arrived anywhere but the inbox, or that the person sent, recorded with its text for Inbox while it is on. */
  kept: number;
  /** Answers read from what the user did to messages in Gmail. */
  corrections: number;
  /** Stopped at `until` or `SPARE_READS`: what was fetched is recorded, the cursor has not moved, and the next sync fetches the rest. */
  unfinished?: true;
}

/**
 * Pull one account's new inbox mail into the store. The cursor moves only once every message has been
 * fetched, so a failure part-way leaves it where it was and the next run reads the same history again. A message read and
 * not recorded (gone from Gmail, not mail, older than Inbox's window) is remembered in `ephemeral` until then, so each run gets further than the last.
 */
export async function syncAccount(
  db: Sql,
  api: GmailApi,
  account: Account,
  now: () => number = Date.now,
  until = Infinity,
  ephemeral: Pick<Ephemeral, 'get' | 'set'> = memoryEphemeral(),
): Promise<SyncReport> {
  // Recorded as the sync time, so the next sync knows which of Mild's own changes its history can contain: those made since this one began.
  const startedAt = now();
  const syncedAt = await lastSyncedAt(db, account.id);
  // On the first sync of a day, before this sync's mail is recorded with them.
  if (syncedAt === null || Math.floor(syncedAt / DAY_MS) !== Math.floor(startedAt / DAY_MS)) {
    try {
      await setSendAs(db, account.id, await api.listSendAs());
    } catch {
      // The last list stands until tomorrow's.
    }
  }
  const { mail: keeping, mailWindow } = await preferences(db);
  // Changing thousands of old messages in Gmail names them all here. Upkeep would forget them the same night (`pruneOld`), so they are never recorded.
  const from = windowStart(mailWindow, startedAt);
  const keeps = ({ labelIds, internalDate }: RawMessage) =>
    !labelIds.some((label) => NOT_MAIL.includes(label)) && (from === null || internalDate >= from || labelIds.includes('INBOX'));
  const pull = await mailOnly(db, account, await pullChanges(api, account.historyId), keeping);
  const byUser = await userChanges(db, account.id, pull.labelChanges, syncedAt ?? 0);
  const known = await recorded(db, account.id, [...pull.messageIds, ...pull.strays, ...(keeping ? pull.elsewhere : [])]);
  const since = (syncedAt ?? startedAt) - LATE;
  const added: MessageFacts[] = [];
  let unrecorded: MessageFacts[] = [];
  let skipped = 0;
  let kept = 0;

  // While Inbox is on, new inbox mail is read whole once (60 units), its text kept as soon as it is recorded, so neither the
  // model nor Inbox reads it again; otherwise its headers (20), and its text only if a model or a rule needs it.
  const texts = new Map<string, Text>();
  const record = async () => {
    await recordSynced(db, account.id, unrecorded, startedAt);
    for (const facts of unrecorded) {
      const text = texts.get(facts.messageId);
      if (text) await keepText(db, account.id, facts.messageId, text, startedAt);
    }
    unrecorded = [];
    texts.clear();
  };
  // Deleted for good since: a read would find nothing.
  const deleted = new Set(pull.deleted);
  const progressKey = `sync:${account.number}:${account.historyId}`;
  const progress = (await ephemeral.get<Progress>(progressKey)) ?? { since: startedAt, passed: {} };
  const { passed } = progress;
  const changes = new Map<string, number>();
  for (const { messageId } of pull.labelChanges) changes.set(messageId, (changes.get(messageId) ?? 0) + 1);
  const isPassed = (id: string) => passed[id] === (changes.get(id) ?? 0);
  const pass = (id: string) => void (passed[id] = changes.get(id) ?? 0);
  let spare = SPARE_READS;
  const stopping = () => spare <= 0 || now() >= until;
  let unfinished = false;
  for (const [id, stray] of [...pull.messageIds.map((id) => [id, false] as const), ...pull.strays.map((id) => [id, true] as const)]) {
    if (known.has(id) || isPassed(id)) continue;
    if (deleted.has(id)) {
      if (!stray) skipped++;
      continue;
    }
    if (stopping()) {
      unfinished = true;
      break;
    }
    const whole = keeping ? await api.getMessage(id) : null;
    const raw = keeping ? (whole?.raw ?? null) : await api.getMetadata(id);
    const arrived = raw?.labelIds.includes('INBOX') && (!stray || raw.internalDate >= since);
    const facts = raw && arrived ? toFacts(account.id, raw) : null;
    // Mild's own digest is never triaged.
    if (!facts || (await isOwnDigest(db, facts.headers))) {
      // Read whole already, with Inbox on: mail that is not new to the inbox, and a digest, are still the person's mail, kept as the copy would.
      const mine = whole && keeps(whole.raw) ? (facts ?? toFacts(account.id, whole.raw)) : null;
      if (mine) {
        if (await recordKept(db, account.id, { facts: mine, text: textOf(whole!.content) }, startedAt)) kept++;
      } else pass(id);
      spare--;
      if (!stray) skipped++;
      continue;
    }
    added.push(facts);
    unrecorded.push(facts);
    if (whole) texts.set(id, textOf(whole.content));
    if (unrecorded.length === CHUNK) await record();
  }

  // While Inbox is on, the rest of the mail too, read whole once (60 units) and recorded with its text, never triaged.
  if (keeping && !unfinished)
    for (const id of pull.elsewhere) {
      if (known.has(id) || deleted.has(id) || isPassed(id)) continue;
      if (stopping()) {
        unfinished = true;
        break;
      }
      spare--;
      const whole = await api.getMessage(id);
      const facts = whole && keeps(whole.raw) ? toFacts(account.id, whole.raw) : null;
      if (!facts) pass(id);
      else if (await recordKept(db, account.id, { facts, text: textOf(whole!.content) }, startedAt)) kept++;
    }

  // Mild's own changes too: the labels are where the mail is now, which is what learning reads.
  await followLabels(db, account.id, pull.labelChanges, startedAt);
  // Inbox kept a new message before Gmail put it in the inbox: now it has, it is new inbox mail like any other stray.
  const late = pull.strays.filter((id) => known.has(id));
  const digests = await knownDigests(db, account.id, late);
  await requeueArrived(
    db,
    account.id,
    late.filter((id) => !digests.has(id)),
    since,
  );
  await recordGone(db, account.id, pull.deleted, startedAt);
  if (unfinished) {
    await record();
    if (!progress.reported && startedAt - progress.since > LATE_SYNC_MS) {
      reportError(new Error('A mailbox has been behind on its Gmail history for over an hour'));
      progress.reported = true;
    }
    await ephemeral.set(progressKey, progress, PROGRESS_MS);
    return { mode: pull.mode, added, skipped, kept, corrections: 0, unfinished };
  }
  // Before the cursor moves: a failure here means the same history is read again, which both tolerate.
  const corrections = await learnFromGmail(
    db,
    account.id,
    byUser.filter((c) => !deleted.has(c.messageId)),
    api,
    startedAt,
  );
  const read = byUser.filter((c) => c.removed.includes('UNREAD')).map((c) => c.messageId);
  await record();
  await recordSync(db, account.id, [], pull.historyId, startedAt, read);
  return { mode: pull.mode, added, skipped, kept, corrections };
}

/**
 * Whether `syncAccount` would find anything: mail new to the inbox, or a change the person made in Gmail. Mild's own
 * changes move Gmail's history too, and are told from the person's as sync tells them, so they begin no pass. Reads
 * history from the cursor (2 quota units a page) and moves nothing.
 */
export async function syncWants(db: Sql, api: GmailApi, account: Account): Promise<boolean> {
  const pull = await mailOnly(db, account, await pullChanges(api, account.historyId), (await preferences(db)).mail);
  if (pull.mode !== 'incremental' || pull.messageIds.length > 0) return true;
  if ((await recorded(db, account.id, pull.strays)).size < pull.strays.length) return true;
  if (pull.elsewhere.length > 0 && (await preferences(db)).mail && (await recorded(db, account.id, pull.elsewhere)).size < pull.elsewhere.length) return true;
  // Mail Mild holds that Gmail deleted for good, which Inbox would otherwise go on listing.
  if ((await recorded(db, account.id, pull.deleted)).size > 0) return true;
  return (await userChanges(db, account.id, pull.labelChanges, (await lastSyncedAt(db, account.id)) ?? 0)).length > 0;
}

/** Which of `ids` the record already holds. */
async function recorded(db: Sql, accountId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .where(and(eq(messages.accountId, accountId), inArray(messages.id, [...ids])));
  return new Set(rows.map((r) => r.id));
}

/**
 * History without Mild's own digests: with Inbox off, one arriving, or read, is nothing for a pass to do. With it on, a
 * digest is the person's mail like any other, recorded and followed for Inbox, and never triaged.
 */
async function mailOnly(db: Sql, account: Account, pull: PullResult, keeping: boolean): Promise<PullResult> {
  if (keeping) return pull;
  const digests = await knownDigests(db, account.id, [
    ...new Set([...pull.messageIds, ...pull.strays, ...pull.elsewhere, ...pull.labelChanges.map((c) => c.messageId)]),
  ]);
  if (digests.size === 0) return pull;
  return {
    ...pull,
    messageIds: pull.messageIds.filter((id) => !digests.has(id)),
    strays: pull.strays.filter((id) => !digests.has(id)),
    elsewhere: pull.elsewhere.filter((id) => !digests.has(id)),
    labelChanges: pull.labelChanges.filter((c) => !digests.has(c.messageId)),
  };
}
