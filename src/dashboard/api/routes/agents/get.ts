import { z } from 'zod';
import { agents } from '../../../../store/agents.ts';
import { Agents } from '../../../types.ts';
import { ok, read } from '../../route.ts';

export default read({
  path: '/api/agents',
  query: z.object({}),
  reply: Agents,
  run: async ({ db, now }) =>
    ok({
      agents: (await agents(db, now())).map(({ id, name, client, scopes, added, used }) => ({ id, name, host: new URL(client).hostname, scopes, added, used })),
    }),
});
