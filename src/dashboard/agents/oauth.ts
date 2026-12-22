import { createHash, randomBytes } from 'node:crypto';
import { type AuthMetadataOptions, oauthMetadataResponse } from '@modelcontextprotocol/server';
import { z } from 'zod';
import type { Ephemeral } from '../../ephemeral/ephemeral.ts';
import { Refusal } from '../../refusal.ts';
import { SCOPES, type Scope } from '../../store/agents.ts';
import { readText } from '../http.ts';
import { NOSNIFF } from '../policy.ts';
import type { AgentAsk } from '../types.ts';
import { type AgentClient, agentClient, redirectOf } from './client.ts';
import { firstTokens, refreshed } from './tokens.ts';

/** Where agents reach Mild, on whichever of its addresses they were given. */
export const MCP_PATH = '/api/mcp';
export const TOKEN_PATH = '/auth/token';
const RESOURCE_METADATA = '/.well-known/oauth-protected-resource';
export const WELL_KNOWN = new Set([RESOURCE_METADATA, `${RESOURCE_METADATA}${MCP_PATH}`, '/.well-known/oauth-authorization-server']);

export const resourceOf = (origin: string) => `${origin}${MCP_PATH}`;

/** How an agent finds out where to ask to be let in, by this address of Mild's own. */
const metadata = (origin: string): AuthMetadataOptions => ({
  oauthMetadata: {
    issuer: origin,
    authorization_endpoint: `${origin}/connect`,
    token_endpoint: `${origin}${TOKEN_PATH}`,
    response_types_supported: ['code'],
    response_modes_supported: ['query'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none'],
    scopes_supported: [...SCOPES],
    client_id_metadata_document_supported: true,
    authorization_response_iss_parameter_supported: true,
  },
  resourceServerUrl: new URL(resourceOf(origin)),
  scopesSupported: [...SCOPES],
  resourceName: 'Mild',
});

/** The two documents above. The resource's is also at its path without `/api/mcp`, the only place some clients look. */
export function wellKnown(request: Request, origin: string): Response | undefined {
  const { pathname } = new URL(request.url);
  const at = pathname === RESOURCE_METADATA ? `${RESOURCE_METADATA}${MCP_PATH}` : pathname;
  return oauthMetadataResponse(new Request(`${origin}${at}`, { method: request.method, headers: request.headers }), metadata(origin));
}

const codeKey = (code: string) => `agentcode:${createHash('sha256').update(code).digest('hex')}`;
/** An agent trades its code at once. */
const CODE_MS = 60_000;

/** What the person allowed, waiting for the agent to come for it with the code. */
type Allowed = { email: string; person: number; client: string; name: string; scopes: Scope[]; resource: string; redirect: string; challenge: string };

/** Who is asking, once everything about the ask holds. Anything wrong is said to the person, never to an address not yet known to be the client's. */
export async function askedBy(ephemeral: Ephemeral, origin: string, ask: AgentAsk): Promise<{ client: AgentClient; host: string; local: boolean }> {
  const client = await agentClient(ephemeral, ask.client_id);
  const { host, local } = redirectOf(client, ask.redirect_uri);
  if (ask.resource !== undefined && ask.resource.replace(/\/$/, '') !== resourceOf(origin))
    throw new Refusal(`${client.name} asked for something other than Mild at this address.`);
  return { client, host, local };
}

/** The scopes an ask is for: all there are when it names none, and always to look, since nothing can be changed unseen. */
export const askedFor = ({ scope }: AgentAsk): Scope[] => SCOPES.filter((s) => s === 'read' || scope === undefined || scope.split(' ').includes(s));

/** Where the browser goes next, back to the agent: with a code for what was allowed, or with the refusal. */
export async function answered(
  ephemeral: Ephemeral,
  origin: string,
  ask: AgentAsk,
  who: { email: string; person: number },
  scopes: Scope[] | null,
): Promise<string> {
  const { client } = await askedBy(ephemeral, origin, ask);
  if (scopes?.some((s) => !askedFor(ask).includes(s))) throw new Refusal(`${client.name} did not ask for that.`);
  const to = new URL(ask.redirect_uri);
  if (scopes === null) to.searchParams.set('error', 'access_denied');
  else {
    const code = randomBytes(32).toString('base64url');
    const allowed: Allowed = {
      ...who,
      client: client.id,
      name: client.name,
      scopes,
      resource: resourceOf(origin),
      redirect: ask.redirect_uri,
      challenge: ask.code_challenge,
    };
    await ephemeral.set(codeKey(code), allowed, CODE_MS);
    to.searchParams.set('code', code);
  }
  if (ask.state !== undefined) to.searchParams.set('state', ask.state);
  to.searchParams.set('iss', origin);
  return to.href;
}

const Trade = z.discriminatedUnion('grant_type', [
  z.object({
    grant_type: z.literal('authorization_code'),
    code: z.string(),
    client_id: z.string(),
    code_verifier: z.string(),
    redirect_uri: z.string().optional(),
    resource: z.string().optional(),
  }),
  z.object({ grant_type: z.literal('refresh_token'), refresh_token: z.string(), client_id: z.string() }),
]);

const said = (status: number, body: object) =>
  new Response(JSON.stringify(body), { status, headers: { ...NOSNIFF, 'content-type': 'application/json', 'cache-control': 'no-store' } });
const refuse = (status: number, error: string) => said(status, { error });

/** `POST /auth/token`: a code, or a refresh token, for tokens. An agent has no secret; PKCE shows it is the one that asked. */
export async function trade(request: Request, issuer: Parameters<typeof firstTokens>[0]): Promise<Response> {
  if (request.method !== 'POST') return new Response(null, { status: 405, headers: { allow: 'POST' } });
  const text = await readText(request, 10_000);
  const sent = Object.fromEntries(new URLSearchParams(text ?? ''));
  if (request.headers.has('authorization') || 'client_secret' in sent || 'client_assertion' in sent) return refuse(401, 'invalid_client');
  if (!['authorization_code', 'refresh_token'].includes(sent['grant_type'] ?? ''))
    return refuse(400, sent['grant_type'] ? 'unsupported_grant_type' : 'invalid_request');
  const { data } = Trade.safeParse(sent);
  if (!data) return refuse(400, 'invalid_request');
  if (data.grant_type === 'refresh_token') {
    const tokens = await refreshed(issuer, data.refresh_token, data.client_id);
    return tokens ? said(200, tokens) : refuse(400, 'invalid_grant');
  }
  // Taken, so it is traded once.
  const allowed = await issuer.ephemeral.take<Allowed>(codeKey(data.code));
  if (
    !allowed ||
    allowed.client !== data.client_id ||
    (data.redirect_uri !== undefined && allowed.redirect !== data.redirect_uri) ||
    allowed.challenge !== createHash('sha256').update(data.code_verifier).digest('base64url')
  )
    return refuse(400, 'invalid_grant');
  if (data.resource !== undefined && data.resource.replace(/\/$/, '') !== allowed.resource) return refuse(400, 'invalid_target');
  const { email, person, client, name, scopes, resource } = allowed;
  const tokens = await firstTokens(issuer, { email, person }, { client, name, scopes, resource });
  return tokens ? said(200, tokens) : refuse(400, 'invalid_grant');
}
