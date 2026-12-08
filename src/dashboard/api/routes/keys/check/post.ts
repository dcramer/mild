import type { AuthenticationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import { Refusal } from '../../../../../refusal.ts';
import { finishKeyCheck } from '../../../../security-key.ts';
import { done, self, write } from '../../../route.ts';

export default write({
  path: '/api/keys/check',
  body: z.strictObject({ response: z.record(z.string(), z.unknown()) }),
  reply: done,
  touches: self,
  beforeKey: true,
  checksKey: () => true,
  run: async (ctx, { response }) => {
    if (!(await finishKeyCheck(ctx, response as unknown as AuthenticationResponseJSON))) throw new Refusal("That key didn't check out. Try again.");
    return { ok: true as const };
  },
});
