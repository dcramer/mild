import { z } from 'zod';
import { digestPlace } from '../../../../store/digests.ts';
import { missing, ok, read } from '../../route.ts';

/** Where the digest a link in its own email names is: the message and conversation to open, or null where Mild holds no copy of it (Inbox off), and its label. */
export default read({
  path: '/api/digest',
  query: z.object({ id: z.coerce.number().int().positive() }),
  reply: z.object({ labelId: z.string(), messageId: z.string().nullable(), threadId: z.string().nullable() }),
  run: async ({ db }, _scope, { id }) => {
    const place = await digestPlace(db, id);
    return place ? ok(place) : missing('No such digest');
  },
});
