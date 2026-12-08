import { z } from 'zod';
import { unmute } from '../../../../../store/muted.ts';
import { accountId, done, named, text, write } from '../../../route.ts';

/** Later replies in the conversation come to the inbox again. What Mute archived stays archived, as in Gmail. */
export default write({
  path: '/api/mail/unmute',
  body: z.strictObject({ accountId, threadId: text() }),
  reply: done,
  touches: named,
  run: async ({ db }, { accountId, threadId }) => {
    await unmute(db, accountId, threadId);
    return { ok: true as const };
  },
});
