import { askedBy, askedFor } from '../../../../agents/oauth.ts';
import { AgentAsk, AskingAgent } from '../../../../types.ts';
import { ok, read } from '../../../route.ts';
import { Refusal } from '../../../../../refusal.ts';

/** Who an agent asking to be let in is, for the person to see before they answer. */
export default read({
  path: '/api/agents/ask',
  query: AgentAsk,
  reply: AskingAgent,
  run: async ({ ephemeral, origin }, _scope, ask) => {
    if (!ephemeral) throw new Refusal('Agents need Google sign-in.');
    const { client, host, local } = await askedBy(ephemeral, origin, ask);
    return ok({ name: client.name, host: new URL(client.id).hostname, redirect: host, local, scopes: askedFor(ask) });
  },
});
