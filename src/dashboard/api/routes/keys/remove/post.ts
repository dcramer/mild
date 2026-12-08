import { z } from 'zod';
import { removeSecurityKey } from '../../../../../store/security-keys.ts';
import { done, self, text, write } from '../../../route.ts';

export default write({
  path: '/api/keys/remove',
  body: z.strictObject({ id: text() }),
  reply: done,
  touches: self,
  fresh: true,
  run: async ({ db }, { id }) => ((await removeSecurityKey(db, id)) ? { ok: true as const } : null),
});
