import { z } from 'zod';
import { securityKeys } from '../../../../store/security-keys.ts';
import { googleForKey } from '../../../security-key.ts';
import { SecurityKeys } from '../../../types.ts';
import { ok, read } from '../../route.ts';

export default read({
  path: '/api/keys',
  query: z.object({}),
  reply: SecurityKeys,
  run: async (ctx) => {
    const keys = await securityKeys(ctx.db);
    const google = ctx.person && ctx.ephemeral ? await ctx.ephemeral.get<boolean>(googleForKey(ctx.person.id)) : null;
    return ok({
      keys: keys.map((key) => ({ id: key.id, added: key.added, used: key.used, address: key.rpId, here: key.rpId === ctx.host })),
      mayAddFirst: !keys.some((key) => key.rpId === ctx.host) && google === true,
    });
  },
});
