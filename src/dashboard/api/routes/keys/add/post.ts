import type { RegistrationResponseJSON } from '@simplewebauthn/server';
import { z } from 'zod';
import { Refusal } from '../../../../../refusal.ts';
import { finishKeyAdd } from '../../../../security-key.ts';
import { done, self, write } from '../../../route.ts';

export default write({
  path: '/api/keys/add',
  body: z.strictObject({ response: z.record(z.string(), z.unknown()) }),
  reply: done,
  touches: self,
  // Only after `add/start`, whose challenge it answers. Adding a key is checking it.
  checksKey: () => true,
  run: async (ctx, { response }) => {
    if (!(await finishKeyAdd(ctx, response as unknown as RegistrationResponseJSON))) throw new Refusal("That key couldn't be added. Try again.");
    return { ok: true as const };
  },
});
