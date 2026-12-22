import { z } from 'zod';
import { answered } from '../../../../agents/oauth.ts';
import { AgentAnswer } from '../../../../types.ts';
import { self, write } from '../../../route.ts';
import { Refusal } from '../../../../../refusal.ts';

/** Let an agent in, or turn it away. Letting one in needs the security key just before: it reads their mail from then on with no key asked. */
export default write({
  path: '/api/agents/answer',
  body: AgentAnswer,
  /** Where the browser goes next, back to the agent. */
  reply: z.object({ to: z.string() }),
  touches: self,
  fresh: (_ctx, { access }) => access !== null,
  run: async ({ ephemeral, origin, person, signedInAs }, { ask, access }) => {
    if (!ephemeral || !person || signedInAs === null) throw new Refusal('Agents need Google sign-in.');
    return { to: await answered(ephemeral, origin, ask, { email: signedInAs, person: person.id }, access) };
  },
});
