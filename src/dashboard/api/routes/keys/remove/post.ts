import { z } from 'zod';
import { Refusal } from '../../../../../refusal.ts';
import { removeSecurityKey, securityKeys } from '../../../../../store/security-keys.ts';
import { done, self, text, write } from '../../../route.ts';

export default write({
  path: '/api/keys/remove',
  body: z.strictObject({ id: text() }),
  reply: done,
  touches: self,
  fresh: true,
  run: async ({ db, requireKey }, { id }) => {
    const keys = await securityKeys(db);
    if (requireKey && keys.length === 1 && keys[0]!.id === id) throw new Refusal('This Mild needs a security key. Add another before removing this one.');
    return (await removeSecurityKey(db, id)) ? { ok: true as const } : null;
  },
});
