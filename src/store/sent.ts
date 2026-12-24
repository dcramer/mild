import { and, eq, inArray, messages } from './query.ts';
import type { Sql } from './sql.ts';
import { openEnvelope } from './content.ts';
import { recordKept } from './kept.ts';
import { envelopeOf, isAutoReply } from '../triage/features.ts';
import { plain } from '../plain.ts';

/**
 * Keep mail the person sent from Mild, so its conversation shows it: a record in `messages` with Gmail's labels for it,
 * decided already (it is theirs, not mail to triage), and what they wrote in `mail_bodies`. `headers` are the headers it
 * went with, names lowercased. Only while Inbox is on (`recordKept`). Safe to repeat.
 */
export async function recordSent(
  db: Sql,
  accountId: string,
  sent: { id: string; threadId: string; labelIds: readonly string[]; headers: Record<string, string>; text: string; hasAttachments: boolean; at: number },
): Promise<void> {
  const envelope = envelopeOf(sent.headers);
  if (!envelope) throw new Error('A sent message has no usable From');
  const facts = {
    accountId,
    messageId: sent.id,
    threadId: sent.threadId,
    ...envelope,
    labelIds: [...sent.labelIds],
    headers: sent.headers,
    receivedAt: sent.at,
  };
  const words = sent.text.trim() === '' ? 0 : sent.text.trim().split(/\s+/).length;
  await recordKept(db, accountId, { facts, text: { text: sent.text, html: null, read: { hasAttachments: sent.hasAttachments, words } } }, sent.at);
}

/** Of these messages, those in the record, and whether each is an automatic reply. */
export async function recordedAutoReplies(db: Sql, accountId: string, ids: readonly string[]): Promise<Map<string, boolean>> {
  const rows = await db
    .select({ id: messages.id, headers: messages.headers })
    .from(messages)
    .where(and(eq(messages.accountId, accountId), inArray(messages.id, [...ids])));
  return new Map(rows.map((r) => [r.id, isAutoReply(plain(openEnvelope(db, accountId, r.id, r)).headers)]));
}
