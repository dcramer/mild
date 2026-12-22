import {
  type ACTION_STATUSES,
  type ACTION_TYPES,
  actions,
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNotNull,
  max,
  messages,
  min,
  ne,
  notInArray,
  or,
} from './query.ts';
import type { Sql } from './sql.ts';
import { actionName, hashOf, openJson, sealJson } from './content.ts';
import { Refusal } from '../refusal.ts';
import { plain } from '../plain.ts';

type ActionStatus = (typeof ACTION_STATUSES)[number];
export type ActionType = (typeof ACTION_TYPES)[number];

/** The label change an action made (or tried to make), as provider label ids. */
export interface LabelChange {
  add: string[];
  remove: string[];
}

export interface ActionPayload extends LabelChange {
  /** For `undo` actions, the id of the action being reversed. */
  undoOf?: number;
  /** For `unsubscribe` actions, which changes no label: the host the request went to. */
  unsubscribe?: string;
  /** For `filter` and `unfilter` actions, which change no message: the rule, and the Gmail filter written for it or taken out. */
  filter?: { ruleId: string; id?: string; criteria?: Record<string, unknown>; action?: Record<string, unknown> };
  /** For `digest` actions, which put a message Mild wrote into the mailbox: the digest. */
  digest?: number;
  /** For `send` and `forward` actions, which change no message: the mail sent, by its Message-ID, and to whom. */
  send?: { messageId: string; to: string[]; cc: string[]; bcc?: string[]; subject: string };
  /** For `draft` actions, which change no message Mild records: the draft, saved in Gmail's Drafts or (`removed`) taken out. */
  draft?: { id: string; gmailId?: string; removed?: true };
}

export interface ActionRecord {
  id: number;
  accountId: string;
  messageId: string;
  type: ActionType;
  payload: ActionPayload;
  originalLabels: string[];
  finalLabels: string[] | null;
  status: ActionStatus;
  error: string | null;
  createdAt: number;
}

const COLUMNS = {
  id: actions.id,
  accountId: actions.accountId,
  messageId: actions.messageId,
  type: actions.type,
  payload: actions.payload,
  originalLabels: actions.originalLabels,
  finalLabels: actions.finalLabels,
  status: actions.status,
  error: actions.error,
  createdAt: actions.createdAt,
};

/** A change's details as stored: they can name a sender (an unsubscribe's host, a filter's criteria). */
export const openPayload = (db: Sql, accountId: string, stored: string): ActionPayload => plain(openJson<ActionPayload>(db, actionName(db, accountId), stored));

const fromRow =
  (db: Sql) =>
  ({
    messageId,
    payload,
    ...r
  }: {
    id: number;
    accountId: string;
    messageId: string | null;
    type: ActionType;
    payload: string;
    originalLabels: string[];
    finalLabels: string[] | null;
    status: ActionStatus;
    error: string | null;
    createdAt: number;
  }): ActionRecord => ({ ...r, messageId: messageId!, payload: openPayload(db, r.accountId, payload) });

/** Write the intent before touching the provider. Returns the action id. */
export async function insertPendingAction(
  db: Sql,
  action: {
    accountId: string;
    messageId: string | null;
    type: ActionType;
    payload: ActionPayload;
    originalLabels: string[];
    decisionId?: number;
    alongside?: number;
  },
  now: number,
): Promise<number> {
  const [row] = await db
    .insert(actions)
    .values({
      accountId: action.accountId,
      messageId: action.messageId,
      type: action.type,
      sendHash: action.payload.send?.messageId ? hashOf(db, action.payload.send.messageId) : null,
      payload: sealJson(db, actionName(db, action.accountId), action.payload),
      originalLabels: action.originalLabels,
      decisionId: action.decisionId ?? null,
      alongside: action.alongside ?? null,
      status: 'pending',
      createdAt: now,
    })
    .onConflictDoNothing()
    .returning({ id: actions.id });
  if (!row) throw new SendPending();
  return row.id;
}

export async function finishAction(db: Sql, id: number, status: ActionStatus, finalLabels: string[] | null, error: string | null, now: number): Promise<void> {
  await db.update(actions).set({ status, finalLabels, error, completedAt: now }).where(eq(actions.id, id));
}

/** How many times a decision's change was sent to Gmail, and whether one of those landed. */
export async function changeTries(db: Sql, decisionId: number): Promise<{ tries: number; landed: boolean }> {
  const rows = await db
    .select({ status: actions.status })
    .from(actions)
    .where(and(eq(actions.decisionId, decisionId), ne(actions.type, 'forward')));
  return { tries: rows.length, landed: rows.some((r) => r.status === 'done') };
}

/** A change still pending this long after it began was cut short: what Gmail made of it is not on its way to the record. */
const LANDING_MS = 5 * 60_000;

/** Which of these messages Mild changed since `since`, with the labels Gmail gave back in the record or about to be. */
export async function changedSince(db: Sql, accountId: string, messageIds: readonly string[], since: number): Promise<Set<string>> {
  if (messageIds.length === 0) return new Set();
  const rows = await db
    .selectDistinct({ messageId: actions.messageId })
    .from(actions)
    .where(
      and(
        eq(actions.accountId, accountId),
        inArray(actions.messageId, [...messageIds]),
        or(and(isNotNull(actions.finalLabels), gt(actions.completedAt, since)), and(eq(actions.status, 'pending'), gte(actions.createdAt, since - LANDING_MS))),
      ),
    );
  return new Set(rows.map((r) => r.messageId!));
}

export async function setActionStatus(db: Sql, id: number, status: ActionStatus): Promise<void> {
  await db.update(actions).set({ status }).where(eq(actions.id, id));
}

export async function getAction(db: Sql, id: number): Promise<ActionRecord | null> {
  const [row] = await db.select(COLUMNS).from(actions).where(eq(actions.id, id));
  return row ? fromRow(db)(row) : null;
}

/** The last thing Mild did to a message's labels that still stands, or null. What the person pressed in Inbox is theirs, carrying out no decision. */
export async function lastStandingChange(db: Sql, accountId: string, messageId: string): Promise<ActionRecord | null> {
  const [row] = await db
    .select(COLUMNS)
    .from(actions)
    .where(
      and(
        eq(actions.accountId, accountId),
        eq(actions.messageId, messageId),
        notInArray(actions.type, ['undo', 'unsubscribe', 'forward']),
        eq(actions.status, 'done'),
        isNotNull(actions.decisionId),
      ),
    )
    .orderBy(desc(actions.id))
    .limit(1);
  return row ? fromRow(db)(row) : null;
}

/** The changes that archived earlier messages of a conversation with `actionId`, the archive of its newest, that still stand. */
export async function standingAlongside(db: Sql, actionId: number): Promise<ActionRecord[]> {
  const rows = await db
    .select(COLUMNS)
    .from(actions)
    .where(and(eq(actions.alongside, actionId), eq(actions.status, 'done')))
    .orderBy(asc(actions.id));
  return rows.map(fromRow(db));
}

/** Actions whose outcome was never confirmed, oldest first. Optionally limited to one message. */
export async function listOpenActions(db: Sql, scope?: { accountId: string; messageId?: string }): Promise<ActionRecord[]> {
  const rows = await db
    .select(COLUMNS)
    .from(actions)
    .where(
      and(
        inArray(actions.status, ['pending', 'unknown']),
        isNotNull(actions.messageId),
        // A copy sent changes no label to check: `sendMail` looks for it by its Message-ID.
        ne(actions.type, 'forward'),
        scope ? and(eq(actions.accountId, scope.accountId), scope.messageId === undefined ? undefined : eq(actions.messageId, scope.messageId)) : undefined,
      ),
    )
    .orderBy(asc(actions.id));
  return rows.map(fromRow(db));
}

/** When the user unsubscribed from this sender through Mild, or null. */
export async function unsubscribedAt(db: Sql, accountId: string, sender: string): Promise<number | null> {
  const [row] = await db
    .select({ at: min(actions.createdAt) })
    .from(actions)
    .innerJoin(messages, and(eq(messages.accountId, actions.accountId), eq(messages.id, actions.messageId)))
    .where(and(eq(actions.accountId, accountId), eq(actions.type, 'unsubscribe'), eq(actions.status, 'done'), eq(messages.senderHash, hashOf(db, sender))));
  return row!.at;
}

/** When an unsubscribe request to this sender last failed or was cut short, or null. */
export async function lastUnsubscribeFailure(db: Sql, accountId: string, sender: string): Promise<number | null> {
  const [row] = await db
    .select({ at: max(actions.createdAt) })
    .from(actions)
    .innerJoin(messages, and(eq(messages.accountId, actions.accountId), eq(messages.id, actions.messageId)))
    .where(
      and(
        eq(actions.accountId, accountId),
        eq(actions.type, 'unsubscribe'),
        inArray(actions.status, ['failed', 'unknown']),
        eq(messages.senderHash, hashOf(db, sender)),
      ),
    );
  return row!.at;
}

export class SendPending extends Refusal {
  constructor() {
    super('Mild cannot tell yet whether this went. Try again in a couple of minutes.');
  }
}

/** The unique index keeps this claim until Gmail is known not to have taken the message. */
export async function sendAttempt(db: Sql, accountId: string, messageId: string) {
  const [row] = await db
    .select({ id: actions.id, status: actions.status, createdAt: actions.createdAt, completedAt: actions.completedAt })
    .from(actions)
    .where(and(eq(actions.accountId, accountId), eq(actions.sendHash, hashOf(db, messageId)), ne(actions.status, 'failed')));
  return row ? { id: row.id, status: row.status, at: row.completedAt ?? row.createdAt } : null;
}

export async function openDigestTries(db: Sql, accountId: string, digest: number) {
  const rows = await db
    .select({ id: actions.id, payload: actions.payload })
    .from(actions)
    .where(and(eq(actions.accountId, accountId), eq(actions.type, 'digest'), inArray(actions.status, ['pending', 'unknown'])));
  return rows.filter((r) => openPayload(db, accountId, r.payload).digest === digest);
}
