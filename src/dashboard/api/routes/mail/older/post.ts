import { z } from 'zod';
import { Refusal } from '../../../../../refusal.ts';
import { listThreads } from '../../../../queries/mail.ts';
import { MailOlder } from '../../../../types.ts';
import { self, text, write } from '../../../route.ts';

/** A page of Gmail's search beyond what Inbox keeps the text of. A write: what it finds new is recorded. */
export default write({
  path: '/api/mail/older',
  body: z.strictObject({ q: text(), next: z.record(z.string().max(200), z.string().max(200)).nullable().default(null) }),
  reply: MailOlder,
  touches: self,
  run: async ({ db, controls }, { q, next }, scope) => {
    if (!controls) throw new Refusal('This dashboard cannot read mail.');
    const page = await controls.findOlder(db, scope.accounts, q, next);
    return { threads: (await listThreads(db, scope, { view: 'all', found: page.found })).threads, next: page.next };
  },
});
