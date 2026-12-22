import { refusedBy, replied } from '../http.ts';
import { type Scope, narrow, sees } from '../scope.ts';
import type { Context, Read, Write } from './route.ts';

/** What a route answered, for the page or an agent alike. */
export interface Answer {
  status: number;
  body: unknown;
}

const refused = (status: number, error: string): Answer => ({ status, body: { error } });

/** Read `route` for whoever sees `whole`. `mailbox` narrows any read to one of the person's own mailboxes. */
export async function runRead(route: Read, ctx: Context, whole: Scope, query: Record<string, unknown>): Promise<Answer> {
  const { mailbox } = query;
  const scope = typeof mailbox === 'string' && mailbox !== '' ? narrow(whole, mailbox) : whole;
  if (!scope) return refused(404, 'No such mailbox');
  const params = route.query.safeParse(query);
  if (!params.success) return refused(400, refusedBy(params.error));
  const reply = await route.run(ctx, scope, params.data);
  return reply.status === 200 ? replied(route.reply, reply.body) : reply;
}

/** Why this person may not make this write, or null if they may. Someone else's data is reported as not there. */
async function refusal(route: Write, ctx: Context, body: unknown, whole: Scope): Promise<Answer | null> {
  const whose = await route.touches(ctx, body);
  if (whose === 'self') return ctx.person ? null : refused(401, 'Sign in to use the dashboard.');
  if (whose === null || whose === 'anyone' || sees(whole, whose.account)) return null;
  return refused(404, 'There is no such thing here.');
}

/** Make a write for whoever sees `whole`. `stale`: what is answered to one that needs the person's security key just before; null when they have just used it, or have none. */
export async function runWrite(route: Write, ctx: Context, whole: Scope, raw: unknown, stale: Answer | null): Promise<Answer> {
  const body = route.body.safeParse(raw);
  if (!body.success) return refused(400, refusedBy(body.error));
  const no = await refusal(route, ctx, body.data, whole);
  if (no) return no;
  if (stale && (route.fresh === true || (route.fresh !== undefined && (await route.fresh(ctx, body.data))))) return stale;
  const result: unknown = await route.run(ctx, body.data, whole);
  return result === null ? refused(400, 'That request is not well formed.') : replied(route.reply, result);
}
