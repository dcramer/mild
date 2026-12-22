import { z } from 'zod';
import { removeAgent } from '../../../../../store/agents.ts';
import { done, self, text, write } from '../../../route.ts';

/** Its tokens stop at once: each call looks for the agent they name. */
export default write({
  path: '/api/agents/remove',
  body: z.strictObject({ id: text() }),
  reply: done,
  touches: self,
  run: async ({ db }, { id }) => ((await removeAgent(db, id)) ? { ok: true as const } : null),
});
