import { type Ephemeral, holding } from '../../ephemeral/ephemeral.ts';
import { type Agent, type AgentAccess, addAgent, agent, keepAgent, removeAgent } from '../../store/agents.ts';
import type { People, Person } from '../../store/people.ts';
import type { Sql } from '../../store/sql.ts';
import { readClaims, signClaims } from '../session.ts';

/** Short, since one leaked works until it ends or the agent is removed. */
const ACCESS_MS = 3_600_000;
/** How long the last refresh token is still answered: two of an agent's processes may refresh at once, and a reply may be lost. */
const GRACE_MS = 60_000;

export interface Tokens {
  access_token: string;
  token_type: 'Bearer';
  expires_in: number;
  refresh_token: string;
  scope: string;
}

/** What tokens are made and checked with. */
interface Issuer {
  people: People;
  ephemeral: Ephemeral;
  secret: string;
  now: () => number;
}

/** Whose agent it is: named as a session is, by the mailbox they were signed in as and who they are. */
interface Whose {
  email: string;
  person: number;
}

/** `change` can do all `read` can. */
export const scopeOf = (access: AgentAccess) => (access === 'change' ? 'read change' : 'read');

const issued = ({ secret, now }: Issuer, whose: Whose, { id, access, resource, turn }: Agent): Tokens => ({
  access_token: signClaims('agent', { e: whose.email, p: whose.person, g: id, r: resource, x: now() + ACCESS_MS }, secret),
  token_type: 'Bearer',
  expires_in: ACCESS_MS / 1000,
  refresh_token: signClaims('agent-refresh', { e: whose.email, p: whose.person, g: id, n: turn }, secret),
  scope: scopeOf(access),
});

/** The person `whose` still names, as for a session: once that mailbox has been removed, or is someone new's, it is no one. */
async function personOf({ people }: Issuer, { e, p }: Record<string, unknown>): Promise<{ person: Person; db: Sql; whose: Whose } | null> {
  if (typeof e !== 'string' || typeof p !== 'number') return null;
  const person = await people.signedIn(e);
  return person?.id === p ? { person, db: await person.open(p), whose: { email: e, person: p } } : null;
}

/** Let an agent in: its first tokens. Null when whoever allowed it is gone. */
export async function firstTokens(issuer: Issuer, whose: Whose, given: Pick<Agent, 'client' | 'name' | 'access' | 'resource'>): Promise<Tokens | null> {
  const found = await personOf(issuer, { e: whose.email, p: whose.person });
  return found && issued(issuer, whose, await addAgent(found.db, given, issuer.now()));
}

/**
 * Its next tokens, for a refresh token, which works once. One used before is a copy in someone else's hands, or the
 * agent's own once a copy was used first: the agent is removed, and must be let in again.
 */
export async function refreshed(issuer: Issuer, token: string, client: string): Promise<Tokens | null> {
  const claims = readClaims('agent-refresh', token, issuer.secret);
  const found = claims && (await personOf(issuer, claims));
  if (!found) return null;
  const { db, whose } = found;
  const id = String(claims['g']);
  return await holding(issuer.ephemeral, `agent:${id}`, async () => {
    const now = issuer.now();
    const known = await agent(db, id, now);
    if (!known || known.client !== client) return null;
    const { n } = claims;
    if (n === known.turn - 1 && now - known.used < GRACE_MS) return issued(issuer, whose, known);
    if (n !== known.turn) {
      await removeAgent(db, id);
      return null;
    }
    const next = { ...known, turn: known.turn + 1, used: now };
    await keepAgent(db, next);
    return issued(issuer, whose, next);
  });
}

/** Whose agent an access token is, as it stands now: one removed since is no one's. */
export async function holderOf(issuer: Issuer, token: string): Promise<{ agent: Agent; person: Person; email: string; db: Sql; expires: number } | null> {
  const claims = readClaims('agent', token, issuer.secret);
  if (!claims || typeof claims['x'] !== 'number' || claims['x'] <= issuer.now()) return null;
  const found = await personOf(issuer, claims);
  const known = found && (await agent(found.db, String(claims['g']), issuer.now()));
  return known && known.resource === claims['r'] ? { agent: known, person: found.person, email: found.whose.email, db: found.db, expires: claims['x'] } : null;
}
