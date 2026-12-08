import { Refusal } from '../../../../../../refusal.ts';
import { hasSecurityKey } from '../../../../../../store/security-keys.ts';
import { googleForKey, startKeyAdd } from '../../../../../security-key.ts';
import { KeyOptions } from '../../../../../types.ts';
import { nothing, self, write } from '../../../../route.ts';

export default write({
  path: '/api/keys/add/start',
  body: nothing,
  reply: KeyOptions,
  touches: self,
  // Another key is added with one in hand; the first only straight after signing in with Google, which a session cookie alone cannot do.
  fresh: true,
  run: async (ctx) => {
    const first = !(await hasSecurityKey(ctx.db));
    if (first && !(ctx.person && (await ctx.ephemeral?.get<boolean>(googleForKey(ctx.person.id)))))
      throw new Refusal('Sign in with Google again, then add the key.');
    return { options: { ...(await startKeyAdd(ctx)) } };
  },
});
