import { and, eq, inArray, lt, messages, mutedThreads, sql } from './query.ts';
import type { Sql } from './sql.ts';

/** Mutes the conversations these recorded messages are in. */
export async function mute(db: Sql, accountId: string, messageIds: readonly string[], now: number): Promise<void> {
  if (messageIds.length === 0) return;
  const threads = await db
    .selectDistinct({ threadId: messages.threadId })
    .from(messages)
    .where(and(eq(messages.accountId, accountId), inArray(messages.id, [...messageIds])));
  if (threads.length === 0) return;
  await db
    .insert(mutedThreads)
    .values(threads.map(({ threadId }) => ({ accountId, threadId, mutedAt: now })))
    .onConflictDoNothing();
}

export async function unmute(db: Sql, accountId: string, threadId: string): Promise<void> {
  await db.delete(mutedThreads).where(and(eq(mutedThreads.accountId, accountId), eq(mutedThreads.threadId, threadId)));
}

export async function isMuted(db: Sql, accountId: string, threadId: string): Promise<boolean> {
  const [row] = await db
    .select({ threadId: mutedThreads.threadId })
    .from(mutedThreads)
    .where(and(eq(mutedThreads.accountId, accountId), eq(mutedThreads.threadId, threadId)));
  return row !== undefined;
}

/**
 * For a message in a muted conversation, whether any message before it addressed the person (To or Cc); null when the
 * conversation is not muted.
 */
export async function mutedBefore(db: Sql, accountId: string, threadId: string, receivedAt: number): Promise<{ addressed: boolean } | null> {
  if (!(await isMuted(db, accountId, threadId))) return null;
  const [row] = await db
    .select({ threadId: messages.threadId })
    .from(messages)
    .where(
      and(
        eq(messages.accountId, accountId),
        eq(messages.threadId, threadId),
        lt(messages.receivedAt, receivedAt),
        sql`${messages.facts}->>'addressed' IN ('to', 'cc')`,
      ),
    )
    .limit(1);
  return { addressed: row !== undefined };
}
