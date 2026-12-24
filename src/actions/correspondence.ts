import type { Sql } from '../store/sql.ts';
import { cachedCorrespondent, rememberCorrespondent } from '../store/senders.ts';
import { recordedAutoReplies } from '../store/sent.ts';
import type { Mailbox } from './mailbox.ts';

/** Whether the owner has ever written to `address`: the cached answer, or a search of sent mail, remembered. Throws when Gmail could not say. */
export async function ownerHasWritten(
  { db, mailbox }: { db: Sql; mailbox: Pick<Mailbox, 'hasWrittenTo'> },
  accountId: string,
  address: string,
  now: number,
): Promise<boolean> {
  const cached = await cachedCorrespondent(db, accountId, address, now, { ask: true });
  if (cached !== undefined) return cached;
  const written = await mailbox.hasWrittenTo(address, async (ids) => await recordedAutoReplies(db, accountId, ids));
  await rememberCorrespondent(db, accountId, address, written, now);
  return written;
}
