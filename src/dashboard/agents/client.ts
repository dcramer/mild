import { createHash } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import https from 'node:https';
import { isIP } from 'node:net';
import { z } from 'zod';
import type { Ephemeral } from '../../ephemeral/ephemeral.ts';
import { isPublicAddress, pinnedTo } from '../../public-address.ts';
import { Refusal } from '../../refusal.ts';

/**
 * Who an agent says it is. Mild registers no clients: a client id is the HTTPS address of a document its maker serves
 * (Client ID Metadata Documents, draft-ietf-oauth-client-id-metadata-document), so its host is what vouches for it.
 */
export interface AgentClient {
  id: string;
  name: string;
  redirects: string[];
}

const TIMEOUT_MS = 5_000;
/** The most the draft says to read. */
const MAX_BYTES = 5_120;
/** Long enough that what the person was shown is what is checked when they answer. */
const KEEP_MS = 10 * 60_000;

const Document = z.object({
  client_id: z.string(),
  client_name: z.string().trim().min(1).max(80),
  redirect_uris: z.array(z.string().max(500)).min(1).max(50),
  grant_types: z.array(z.string()).optional(),
  response_types: z.array(z.string()).optional(),
  token_endpoint_auth_method: z.string().optional(),
  token_endpoint_auth_methods_supported: z.array(z.string()).optional(),
  client_secret: z.never().optional(),
});

/** A plain HTTPS address of a document, written the one way it is compared: no port, credentials, fragment, query or dot segments. */
function documentAt(id: string): URL {
  const url = URL.canParse(id) ? new URL(id) : null;
  if (!url || url.href !== id || url.protocol !== 'https:' || url.username || url.password || url.port || url.hash || url.search || url.pathname === '/')
    throw new Refusal('This app did not say who it is by an address Mild can check.');
  return url;
}

/** The document, over a connection to an address already found to be public. No redirect is followed, and nothing is sent but the request. */
const read = (url: URL, address: string) =>
  new Promise<string>((resolve, reject) => {
    const asked = https.request(
      url,
      { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(TIMEOUT_MS), lookup: pinnedTo(address) },
      (response) => {
        const stop = (why: string) => {
          reject(new Error(why));
          asked.destroy();
        };
        if (response.statusCode !== 200) return stop(`answered ${response.statusCode}`);
        let text = '';
        response.setEncoding('utf8');
        response.on('data', (chunk: string) => {
          text += chunk;
          if (text.length > MAX_BYTES) stop('sent too much');
        });
        response.on('end', () => resolve(text));
        response.on('error', reject);
      },
    );
    asked.on('error', reject);
    asked.end();
  });

async function fetched(id: string): Promise<AgentClient> {
  const url = documentAt(id);
  const unreachable = new Refusal(`Mild could not read who this app is from ${url.hostname}. Try again.`);
  const addresses = isIP(url.hostname) ? [] : await lookup(url.hostname, { all: true }).catch(() => []);
  const [first] = addresses;
  if (!first || !addresses.every((a) => isPublicAddress(a.address))) throw unreachable;
  const text = await read(url, first.address).catch(() => {
    throw unreachable;
  });
  const wrong = new Refusal(`What ${url.hostname} says of this app is not something Mild can accept.`);
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw wrong;
  }
  const { data } = Document.safeParse(json);
  if (!data || data.client_id !== id) throw wrong;
  const auth = data.token_endpoint_auth_methods_supported ?? [data.token_endpoint_auth_method ?? 'none'];
  if (
    !auth.includes('none') ||
    !(data.grant_types ?? ['authorization_code']).includes('authorization_code') ||
    !(data.response_types ?? ['code']).includes('code')
  )
    throw wrong;
  return { id, name: data.client_name, redirects: data.redirect_uris };
}

/** Who `id` is. Kept a little while; a failure never is. */
export async function agentClient(ephemeral: Ephemeral, id: string): Promise<AgentClient> {
  const key = `agentclient:${createHash('sha256').update(id).digest('hex')}`;
  const known = await ephemeral.get<AgentClient>(key);
  if (known) return known;
  const client = await fetched(id);
  await ephemeral.set(key, client, KEEP_MS);
  return client;
}

const LOOPBACK = new Set(['localhost', '127.0.0.1', '[::1]']);

/**
 * Where to send the person back to: one of the client's own addresses, exactly. An app on their computer listens on
 * whatever port is free, so for one the port is not compared (RFC 8252). `local`: any program there could be behind it.
 */
export function redirectOf(client: AgentClient, given: string): { host: string; local: boolean } {
  const refused = new Refusal(`${client.name} asked to be answered at an address that is not its own.`);
  if (!URL.canParse(given)) throw refused;
  const url = new URL(given);
  const local = url.protocol === 'http:' && LOOPBACK.has(url.hostname);
  if (!local && url.protocol !== 'https:') throw refused;
  const portless = (address: string) => {
    if (!URL.canParse(address)) return null;
    const at = new URL(address);
    at.port = '';
    return at.href;
  };
  if (!client.redirects.some((own) => own === given || (local && portless(own) === portless(given)))) throw refused;
  return { host: url.hostname, local };
}
