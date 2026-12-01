import type { GmailApi } from '../gmail/api.ts';
import { type Picture, keepPictures, waitingForPictures } from '../store/kept.ts';
import type { Sql } from '../store/sql.ts';

/** Messages a pass fetches the pictures of: most have one or two, a logo in a signature, at 20 units each. */
const PER_PASS = 50;

/**
 * Fetch from Gmail the pictures kept mail's HTML draws, and keep them with its text, so the reader draws them as Gmail
 * does without asking Gmail each time it opens. Each part is fetched once: kept, or found gone, its message is done.
 * Returns how many messages it went through.
 */
export async function fetchPictures(db: Sql, api: Pick<GmailApi, 'getAttachment'>, accountId: string, over: () => boolean): Promise<number> {
  let done = 0;
  for (const { messageId, drawn } of await waitingForPictures(db, accountId, PER_PASS)) {
    if (over()) break;
    const pictures = new Map<string, Picture>();
    for (const file of drawn) {
      const data = await api.getAttachment(messageId, file.gmailId);
      if (data) pictures.set(file.cid!, { type: file.type, data });
    }
    await keepPictures(db, accountId, messageId, pictures);
    done++;
  }
  return done;
}
