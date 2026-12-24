import type { LookupAddress } from 'node:dns';
import { createHash } from 'node:crypto';
import {
  Client,
  type OAuthClientProvider,
  type StoredOAuthClientInformation,
  StreamableHTTPClientTransport,
  type StoredOAuthTokens,
} from '@modelcontextprotocol/client';
import { http, HttpResponse } from 'msw/http';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MCP_PATH, TOKEN_PATH } from '../../src/dashboard/agents/oauth.ts';
import { AGENT_DAYS } from '../../src/store/agents.ts';
import { setRule } from '../../src/store/rules.ts';
import type { Browser } from '../fixtures.ts';
import { DAY, MINUTE } from '../helpers.ts';
import { softKey } from '../security-key.ts';
import { AT, ME, OTHER, theApp } from './app.ts';
import { everyRouteAnswered } from './areas.ts';

const ORIGIN = 'http://localhost:3000';
const MCP = `${ORIGIN}${MCP_PATH}`;
const AGENT = 'https://agent.example.com/client.json';
const BACK = 'https://agent.example.com/callback';
const HERE = 'http://127.0.0.1:49152/callback';

/** Where every agent's host resolves to. */
const dns = vi.hoisted(() => ({ addresses: [] as LookupAddress[] }));
vi.mock('node:dns/promises', () => ({ lookup: async () => dns.addresses }));

const { fake, start, settled, withInbox } = theApp();
beforeEach(() => {
  dns.addresses = [{ address: '93.184.216.34', family: 4 }];
  serves(document());
});

const document = (over: Record<string, unknown> = {}) => ({
  client_id: AGENT,
  client_name: 'Helper',
  redirect_uris: [BACK, 'http://127.0.0.1/callback'],
  token_endpoint_auth_method: 'none',
  ...over,
});
/** What the agent's maker serves at its client id. */
const serves = (body: unknown, init?: { status?: number; headers?: Record<string, string> }) =>
  fake.also(http.get(AGENT, () => (typeof body === 'string' ? new HttpResponse(body, init) : HttpResponse.json(body as object, init))));

const GIVES = { read: ['read'], change: ['read', 'change'] };

type App = Awaited<ReturnType<typeof start>>;
const reach =
  (sift: App) =>
  async (url: string | URL, init: RequestInit = {}): Promise<Response> =>
    await sift.sift.respond(new Request(url, { ...init, headers: { ...Object.fromEntries(new Headers(init.headers)), host: 'localhost:3000' } }));

/** An agent as the official MCP client is one: it finds out for itself where to ask, and keeps what it is given. */
function agentOf(sift: App, { redirect = BACK, legacy = false }: { redirect?: string; legacy?: boolean } = {}) {
  let asked: URL | undefined;
  let verifier = '';
  let tokens: StoredOAuthTokens | undefined;
  let known: StoredOAuthClientInformation | undefined;
  const provider: OAuthClientProvider = {
    redirectUrl: redirect,
    clientMetadataUrl: AGENT,
    clientMetadata: { redirect_uris: [redirect] },
    state: () => 'its-state',
    clientInformation: () => known,
    saveClientInformation: (given) => void (known = given),
    tokens: () => tokens,
    saveTokens: (given) => void (tokens = given),
    redirectToAuthorization: (url) => void (asked = url),
    saveCodeVerifier: (given) => void (verifier = given),
    codeVerifier: () => verifier,
  };
  const transport = () => new StreamableHTTPClientTransport(new URL(MCP), { authProvider: provider, fetch: reach(sift) });
  const connect = async () => {
    const client = new Client({ name: 'helper', version: '1' }, { versionNegotiation: { mode: legacy ? 'legacy' : 'auto' } });
    await client.connect(transport());
    return client;
  };
  /** Turned away for want of a token: what it opens in the person's browser. */
  const asks = async () => {
    await expect(connect()).rejects.toThrow();
    return Object.fromEntries(asked!.searchParams);
  };
  /** Let in by the person in `browser`, and connected. */
  const letIn = async (browser: Browser, access: 'read' | 'change') => {
    const answer = await browser.call('POST', '/api/agents/answer', { ask: await asks(), scopes: GIVES[access] });
    expect(answer.status, JSON.stringify(answer.body)).toBe(200);
    await transport().finishAuth(new URL(String(answer.body['to'])).searchParams);
    return await connect();
  };
  return { asks, letIn, connect, asked: () => asked!, tokens: () => tokens!, keep: (given: StoredOAuthTokens) => void (tokens = given) };
}

const names = async (client: Client) => (await client.listTools()).tools.map((tool) => tool.name);
async function use(client: Client, name: string, given: Record<string, unknown> = {}) {
  const result = await client.callTool({ name, arguments: given });
  const text = (result.content as { text: string }[])[0]!.text;
  return { isError: result.isError === true, text, body: result.isError ? {} : (JSON.parse(text) as Record<string, any>) };
}

const VERIFIER = 'v'.repeat(43);
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url');
const ask = (over: Record<string, string> = {}) => ({
  client_id: AGENT,
  redirect_uri: BACK,
  response_type: 'code',
  code_challenge: CHALLENGE,
  code_challenge_method: 'S256',
  ...over,
});
const who = async (browser: Browser, over: Record<string, string> = {}) =>
  await browser.call('GET', `/api/agents/ask?${new URLSearchParams(ask(over)).toString()}`);

/** Tokens straight from the token endpoint, for what the official client would not do. */
const trade = async (sift: App, form: Record<string, string>) => {
  const response = await reach(sift)(`${ORIGIN}${TOKEN_PATH}`, { method: 'POST', body: new URLSearchParams(form) });
  return { status: response.status, body: (await response.json()) as Record<string, string> };
};
const codeFor = async (browser: Browser, access: 'read' | 'change' = 'read') => {
  const { body } = await browser.call('POST', '/api/agents/answer', { ask: ask(), scopes: GIVES[access] });
  return new URL(String(body['to'])).searchParams.get('code')!;
};
const withCode = (code: string, over: Record<string, string> = {}) => ({
  grant_type: 'authorization_code',
  code,
  client_id: AGENT,
  redirect_uri: BACK,
  code_verifier: VERIFIER,
  ...over,
});
const refresh = (token: string) => ({ grant_type: 'refresh_token', refresh_token: token, client_id: AGENT });
const list = (token?: string, headers: Record<string, string> = {}): RequestInit => ({
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    ...(token ? { authorization: `Bearer ${token}` } : {}),
    ...headers,
  },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list', params: {} }),
});

describe('an agent asking to be let in', () => {
  it('is told where to ask, shown to the person by name and host, and sent back with what they chose', async () => {
    const { sift, me } = await settled();
    const agent = agentOf(sift);
    const asked = await agent.asks();
    expect(agent.asked().origin + agent.asked().pathname).toBe(`${ORIGIN}/connect`);
    expect(asked).toMatchObject({ client_id: AGENT, redirect_uri: BACK, resource: MCP, scope: 'read change', code_challenge_method: 'S256' });

    const shown = await me.call('GET', `/api/agents/ask?${new URLSearchParams(asked).toString()}`);
    expect(shown.body).toEqual({ name: 'Helper', host: 'agent.example.com', redirect: 'agent.example.com', local: false });

    const client = await agent.letIn(me, 'read');
    expect(await use(client, 'get_status')).toMatchObject({ body: { accounts: [{ id: ME }], mail: false } });
    expect((await me.call('GET', '/api/agents')).body).toMatchObject({ agents: [{ name: 'Helper', host: 'agent.example.com', scopes: ['read'] }] });
  });

  it('is answered the same by a client of the protocol before this one', async () => {
    const { sift, me } = await settled();
    const client = await agentOf(sift, { legacy: true }).letIn(me, 'read');
    expect(await use(client, 'get_status')).toMatchObject({ body: { accounts: [{ id: ME }] } });
  });

  it('on this computer may use any port, and is said to be here', async () => {
    const { me } = await settled();
    expect((await who(me, { redirect_uri: HERE })).body).toMatchObject({ redirect: '127.0.0.1', local: true });
  });

  it('may be let change things though it asked only to look, and its tokens say so', async () => {
    const { sift, me } = await settled();
    const { body } = await me.call('POST', '/api/agents/answer', { ask: ask({ scope: 'read' }), scopes: ['read', 'change'] });
    const code = new URL(String(body['to'])).searchParams.get('code')!;
    expect(await trade(sift, withCode(code))).toMatchObject({ status: 200, body: { scope: 'read change' } });
    expect((await me.call('GET', '/api/agents')).body).toMatchObject({ agents: [{ scopes: ['read', 'change'] }] });
  });

  it('is told no when turned away, and gets no code', async () => {
    const { me } = await settled();
    const { body } = await me.call('POST', '/api/agents/answer', { ask: ask({ state: 's' }), scopes: null });
    expect(body['to']).toBe(`${BACK}?error=access_denied&state=s&iss=${encodeURIComponent(ORIGIN)}`);
    expect((await me.call('GET', '/api/agents')).body).toEqual({ agents: [] });
  });

  it('is refused at an address that is not its own', async () => {
    const { me } = await settled();
    for (const redirect_uri of ['https://elsewhere.example.com/callback', `${BACK}/more`, 'http://agent.example.com/callback', 'http://127.0.0.1:1/other']) {
      expect((await who(me, { redirect_uri })).status, redirect_uri).toBe(409);
      expect((await me.call('POST', '/api/agents/answer', { ask: ask({ redirect_uri }), scopes: ['read'] })).status, redirect_uri).toBe(409);
    }
    expect((await who(me, { resource: 'https://elsewhere.example.com/api/mcp' })).status).toBe(409);
  });

  it('must say who it is with a document Mild can read at its client id', async () => {
    const { me } = await settled();
    const bad: [string, () => void][] = [
      ['another id', () => serves(document({ client_id: 'https://agent.example.com/other.json' }))],
      ['a secret', () => serves(document({ client_secret: 's' }))],
      ['only a way to sign in that needs a secret', () => serves(document({ token_endpoint_auth_method: 'client_secret_basic' }))],
      ['no name', () => serves(document({ client_name: undefined }))],
      ['no JSON', () => serves('<html>')],
      ['too much', () => serves(document({ about: 'x'.repeat(6_000) }))],
      ['a redirect', () => serves('', { status: 302, headers: { location: 'https://agent.example.com/other.json' } })],
      ['a host inside the network', () => void (dns.addresses = [{ address: '10.0.0.8', family: 4 }])],
    ];
    for (const [what, set] of bad) {
      set();
      expect((await who(me)).status, what).toBe(409);
    }
    for (const client_id of ['http://agent.example.com/client.json', 'https://agent.example.com/', 'https://127.0.0.1/client.json', 'helper'])
      expect((await who(me, { client_id })).status, client_id).toBe(409);
  });

  it('is let in only with the security key just used, by someone who has one', async () => {
    const { me } = await settled();
    const key = softKey(ORIGIN);
    await me.signIn(ME, { forKey: true });
    const adding = await me.call('POST', '/api/keys/add/start', {});
    await me.call('POST', '/api/keys/add', { response: key.create(adding.body['options'] as Record<string, unknown>) });
    vi.setSystemTime(AT + 10 * MINUTE);
    expect(await me.call('POST', '/api/agents/answer', { ask: ask(), scopes: ['read'] })).toMatchObject({ status: 403, body: { key: 'fresh' } });
    expect((await me.call('POST', '/api/agents/answer', { ask: ask(), scopes: null })).status).toBe(200);
  });
});

describe('an agent’s tokens', () => {
  it('are given once for a code, to the client that asked', async () => {
    const { sift, me } = await settled();
    const wrong: Record<string, string>[] = [{ code_verifier: 'w'.repeat(43) }, { client_id: 'https://agent.example.com/other.json' }, { redirect_uri: HERE }];
    for (const over of wrong) expect(await trade(sift, withCode(await codeFor(me), over))).toEqual({ status: 400, body: { error: 'invalid_grant' } });
    expect(await trade(sift, withCode(await codeFor(me), { resource: 'https://elsewhere.example.com' }))).toMatchObject({ body: { error: 'invalid_target' } });

    const code = await codeFor(me);
    expect(await trade(sift, withCode(code))).toMatchObject({ status: 200, body: { scope: 'read', token_type: 'Bearer' } });
    expect(await trade(sift, withCode(code))).toMatchObject({ status: 400 });
    const late = await codeFor(me);
    vi.setSystemTime(AT + 2 * MINUTE);
    expect(await trade(sift, withCode(late))).toMatchObject({ status: 400 });
  });

  it('are renewed by the client itself when they end', async () => {
    const { sift, me } = await settled();
    const agent = agentOf(sift);
    await agent.letIn(me, 'read');
    const first = agent.tokens();
    vi.setSystemTime(AT + 61 * MINUTE);
    expect(await use(await agent.connect(), 'get_status')).toMatchObject({ isError: false });
    expect(agent.tokens().refresh_token).not.toBe(first.refresh_token);
  });

  it('are good for two refreshes at once, and end when an old one is used later', async () => {
    const { sift, me } = await settled();
    const first = (await trade(sift, withCode(await codeFor(me)))).body['refresh_token']!;
    const second = await trade(sift, refresh(first));
    expect(await trade(sift, refresh(first))).toMatchObject({ status: 200 });

    vi.setSystemTime(AT + 5 * MINUTE);
    expect(await trade(sift, refresh(first))).toMatchObject({ status: 400, body: { error: 'invalid_grant' } });
    expect(await trade(sift, refresh(second.body['refresh_token']!))).toMatchObject({ status: 400 });
    expect((await reach(sift)(MCP, list(second.body['access_token']))).status).toBe(401);
    expect((await me.call('GET', '/api/agents')).body).toEqual({ agents: [] });
  });

  it('stop the moment the agent is removed, and when it goes unused', async () => {
    const { sift, me } = await settled();
    const agent = agentOf(sift);
    const client = await agent.letIn(me, 'read');
    const [{ id }] = (await me.call('GET', '/api/agents')).body['agents'] as [{ id: string }];
    expect((await me.call('POST', '/api/agents/remove', { id })).status).toBe(200);
    await expect(use(client, 'get_status')).rejects.toThrow();
    expect((await me.call('POST', '/api/agents/remove', { id })).status).toBe(400);

    const { body } = await trade(sift, withCode(await codeFor(me)));
    vi.setSystemTime(AT + (AGENT_DAYS + 1) * DAY);
    expect(await trade(sift, refresh(body['refresh_token']!))).toMatchObject({ status: 400 });
  });

  it('are not renewed for an agent removed at the same moment', async () => {
    const { sift, me } = await settled();
    const { body } = await trade(sift, withCode(await codeFor(me)));
    const [{ id }] = (await me.call('GET', '/api/agents')).body['agents'] as [{ id: string }];
    await Promise.all([trade(sift, refresh(body['refresh_token']!)), me.call('POST', '/api/agents/remove', { id })]);
    expect((await me.call('GET', '/api/agents')).body).toEqual({ agents: [] });
  });

  it('are the only way in: not a session, not a page elsewhere, not another kind of token', async () => {
    const { sift, me } = await settled();
    const { body } = await trade(sift, withCode(await codeFor(me)));
    const mcp = async (init: RequestInit) => await reach(sift)(MCP, init);
    expect((await mcp(list(body['access_token']))).status).toBe(200);
    expect((await mcp(list(body['access_token'], { origin: 'https://elsewhere.example.com' }))).status).toBe(403);
    expect((await mcp(list(body['refresh_token']))).status).toBe(401);
    expect((await me.call('POST', MCP_PATH, {})).status).toBe(401);
    const none = await mcp(list());
    expect(none.status).toBe(401);
    expect(none.headers.get('www-authenticate')).toContain(`resource_metadata="${ORIGIN}/.well-known/oauth-protected-resource${MCP_PATH}"`);
  });
});

describe('what an agent can do', () => {
  /** What the two modes do not share. */
  const INBOX = ['search_mail', 'read_conversation', 'search_older_mail', 'fetch_text', 'list_proposals'];

  it('with Inbox off, works through suggestions, and is not offered what needs the copy', async () => {
    const { sift, box, me, arrives } = await settled();
    const id = box.deliver({ from: 'Shop <shop@example.com>', subject: 'Receipt', text: 'Thanks for your order.' });
    await arrives();
    await sift.judged(ME, id, 'receipts');
    const client = await agentOf(sift).letIn(me, 'change');

    const offered = await names(client);
    expect(offered).toContain('list_suggestions');
    expect(offered.filter((name) => [...INBOX, 'change_mail'].includes(name))).toEqual([]);
    expect(client.getInstructions()).toContain('Inbox is off');
    expect(JSON.stringify((await use(client, 'list_suggestions')).body)).toContain('Receipt');
    await expect(use(client, 'search_mail')).rejects.toThrow(/disabled/);

    const answered = await use(client, 'answer_message', {
      accountId: ME,
      sender: 'shop@example.com',
      label: 'receipts',
      disposition: 'archive',
      messageId: id,
    });
    expect(answered, answered.text).toMatchObject({ isError: false });
    await sift.work();
    expect(box.labelsOf(id)).not.toContain('INBOX');
  });

  it('with Inbox on, searches, reads and archives from the copy', async () => {
    const { sift, box, me, arrives } = await withInbox();
    const id = box.deliver({ from: 'Ada <ada@example.com>', subject: 'Lunch?', text: 'Lunch on Friday?' });
    await arrives();
    const client = await agentOf(sift).letIn(me, 'change');

    const offered = await names(client);
    expect(offered).toEqual(expect.arrayContaining([...INBOX, 'change_mail']));
    expect(offered).not.toContain('list_suggestions');
    expect(client.getInstructions()).toContain('Inbox is on');

    const found = await use(client, 'search_mail', { q: 'lunch' });
    const [thread] = found.body['threads'];
    expect(thread).toMatchObject({ subject: 'Lunch?', messageIds: [id] });
    expect((await use(client, 'read_conversation', { threadId: thread.threadId, accountId: ME })).text).toContain(id);
    expect((await use(client, 'read_message', { messageId: id, accountId: ME })).text).toContain('Lunch on Friday?');

    expect(await use(client, 'change_mail', { accountId: ME, messageIds: [id], change: 'archive' })).toMatchObject({ isError: false });
    expect(box.labelsOf(id)).not.toContain('INBOX');
  });

  it('only looks, when let in only to look', async () => {
    const { sift, me } = await withInbox();
    const client = await agentOf(sift).letIn(me, 'read');
    const { tools } = await client.listTools();
    expect(tools.filter((tool) => tool.annotations?.readOnlyHint !== true)).toEqual([]);
    expect(client.getInstructions()).toContain('You can only look');
    await expect(use(client, 'add_rule', { match: { from: ['x@example.com'] }, disposition: 'archive' })).rejects.toThrow(/not found/);
    expect((await me.call('GET', '/api/rules')).body).toMatchObject({ rules: [] });
  });

  it('never forwards mail, and says why a request is wrong', async () => {
    const { sift, me } = await settled();
    const db = await sift.db(ME);
    const client = await agentOf(sift).letIn(me, 'change');
    expect(await use(client, 'add_rule', { match: { from: ['x@example.com'] }, disposition: 'archive' })).toMatchObject({ isError: false });
    const forwarding = { match: { from: ['x@example.com'] }, disposition: 'archive', forward: 'someone@example.org' };
    const refused = await use(client, 'add_rule', forwarding);
    expect(refused).toMatchObject({ isError: true });
    expect(refused.text).toContain('security key');

    const id = await setRule(db, { from: ['y@example.com'] }, { disposition: 'archive', forward: 'someone@example.org' }, 'user', AT);
    expect((await use(client, 'edit_rule', { id, match: { from: ['z@example.com'] }, disposition: 'archive', forward: 'someone@example.org' })).isError).toBe(
      true,
    );
    expect(await use(client, 'remove_rule', { id: 'none' })).toMatchObject({ isError: true });
  });

  it('reaches only the mail of whoever let it in', async () => {
    const { sift, me } = await settled();
    const theirs = fake.google.mailbox(OTHER);
    const other = await sift.settled(OTHER);
    const id = theirs.deliver({ from: 'ada@example.com', subject: 'Theirs alone' });
    await other.call('POST', '/api/check', {});
    await sift.work();
    const client = await agentOf(sift).letIn(me, 'read');
    expect((await use(client, 'list_decisions', { days: '90' })).text).not.toContain('Theirs alone');
    expect(await use(client, 'list_decisions', { mailbox: OTHER })).toMatchObject({ isError: true, text: 'No such mailbox' });
    expect((await use(client, 'read_message', { messageId: id, accountId: OTHER })).isError).toBe(true);
  });
});

everyRouteAnswered('agents');
