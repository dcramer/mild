import { z } from 'zod';
import { SCOPES } from '../../store/agents.ts';

const scopes = z.array(z.enum(SCOPES)).min(1);

/** What an agent's authorization request says (OAuth 2.1), as it is in `/connect`'s address. */
export const AgentAsk = z.object({
  client_id: z.string().min(1).max(500),
  redirect_uri: z.string().min(1).max(500),
  response_type: z.literal('code'),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal('S256'),
  state: z.string().max(1000).optional(),
  scope: z.string().max(200).optional(),
  resource: z.string().max(500).optional(),
});
export type AgentAsk = z.infer<typeof AgentAsk>;

/** GET /api/agents/ask: who is asking. */
export const AskingAgent = z.object({
  name: z.string(),
  /** Whose word that name is: the host its client id is at. */
  host: z.string(),
  /** Where the browser goes back to, and whether that is this computer, where any program could be the one asking. */
  redirect: z.string(),
  local: z.boolean(),
  scopes,
});
export type AskingAgent = z.infer<typeof AskingAgent>;

/** The body of POST /api/agents/answer. `scopes`: those the person allowed; null, not let in. */
export const AgentAnswer = z.strictObject({ ask: AgentAsk, scopes: scopes.nullable() });

/** GET /api/agents: those let in, newest first. */
export const Agents = z.object({
  agents: z.array(z.object({ id: z.string(), name: z.string(), host: z.string(), scopes, added: z.number(), used: z.number() })),
});
export type Agents = z.infer<typeof Agents>;
