import { randomBytes } from 'node:crypto';
import { DAY_MS } from '../time.ts';
import { credentials } from './credentials.ts';
import type { Sql } from './sql.ts';

/**
 * Every scope there is. `read`: look at everything Mild shows the person. `change`: what they could change on the dashboard,
 * less what is theirs alone (docs/mcp.md). Each tool names the one it needs (src/dashboard/agents/tools.ts).
 */
export const SCOPES = ['read', 'change'] as const;
export type Scope = (typeof SCOPES)[number];

/** Someone's agent, let in over MCP: kept with their sign-ins, so it is encrypted and goes when they do. Its tokens are never kept. */
export interface Agent {
  id: string;
  /** Its client id: the address of the document that says who it is. */
  client: string;
  name: string;
  /** What the person let it do. */
  scopes: Scope[];
  /** The MCP address its tokens are for. */
  resource: string;
  added: number;
  /** When it last came for a token, which one at work does each hour. */
  used: number;
  /**
   * How many times it has come for a token. Its refresh token names the turn it is good for, so one used before is known
   * for a copy (`refreshed`, src/dashboard/agents/tokens.ts), and none is kept here.
   */
  turn: number;
}

/** An agent unused this long must be let in again, as a session must be signed in to again. */
export const AGENT_DAYS = 30;

const kept = (db: Sql) => credentials(db, 'agent');

function opened(id: string, text: string | null, now: number): Agent | null {
  if (!text) return null;
  const found = { ...(JSON.parse(text) as Omit<Agent, 'id'>), id };
  return now - found.used < AGENT_DAYS * DAY_MS ? found : null;
}

/** The agent, unless it was removed or has gone unused too long. */
export const agent = async (db: Sql, id: string, now: number): Promise<Agent | null> => opened(id, await (await kept(db)).read(id), now);

/** Work on an agent with its row held: a refresh writes the whole row, and could otherwise bring back one removed at the same moment. */
export const holdingAgent = <T>(db: Sql, id: string, now: number, work: (tx: Sql, known: Agent | null) => Promise<T>): Promise<T> =>
  db.transaction(async (tx) => work(tx, opened(id, await (await kept(tx)).hold(id), now)));

/** Those still let in, newest first. */
export async function agents(db: Sql, now: number): Promise<Agent[]> {
  const found = await Promise.all((await (await kept(db)).keys()).map((id) => agent(db, id, now)));
  return found.filter((a) => a !== null).toSorted((a, b) => b.added - a.added);
}

export async function keepAgent(db: Sql, { id, ...agent }: Agent): Promise<void> {
  await (await kept(db)).write(id, JSON.stringify(agent));
}

/** Let one in, and drop those gone unused. */
export async function addAgent(db: Sql, given: Pick<Agent, 'client' | 'name' | 'scopes' | 'resource'>, now: number): Promise<Agent> {
  const store = await kept(db);
  for (const id of await store.keys()) if (!(await agent(db, id, now))) await store.remove(id);
  const added: Agent = { ...given, id: randomBytes(16).toString('hex'), added: now, used: now, turn: 0 };
  await keepAgent(db, added);
  return added;
}

export async function removeAgent(db: Sql, id: string): Promise<boolean> {
  const store = await kept(db);
  if ((await store.read(id)) === null) return false;
  await store.remove(id);
  return true;
}
