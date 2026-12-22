import { z } from 'zod';
import { subdomainsOf } from '../../../../queries/contacts.ts';
import { Subdomains } from '../../../../types.ts';
import { ok, read } from '../../../route.ts';
import { lower } from '../../../shared/senders.ts';

/** The subdomains of `of` (domains, commas between) the person has mail from, for a rule to name. */
export default read({
  path: '/api/domain/subdomains',
  query: z.object({ of: lower.pipe(z.string().max(2000)) }),
  reply: Subdomains,
  run: async ({ db }, scope, { of }) => ok(await subdomainsOf(db, scope, of.split(',').filter(Boolean))),
});
