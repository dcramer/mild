import { z } from 'zod';
import { suggestAddresses, suggestInSearch } from '../../../../queries/addresses.ts';
import { suggestSenders } from '../../../../queries/contacts.ts';
import { AddressSuggestion } from '../../../../types.ts';
import { ok, read } from '../../../route.ts';

const SUGGEST = { known: suggestAddresses, senders: suggestSenders, anyone: suggestInSearch };

/** Whom to suggest as a name or address is typed (`q`): whom the person may write to; for a rule (`senders`), whom they have mail from; for a search (`anyone`), both. */
export default read({
  path: '/api/mail/addresses',
  query: z.object({
    q: z.string().max(200),
    who: z.enum(['known', 'senders', 'anyone']).default('known'),
    limit: z.coerce.number().int().positive().max(20).catch(8),
  }),
  reply: z.object({ addresses: z.array(AddressSuggestion) }),
  run: async ({ db }, scope, { q, who, limit }) => ok({ addresses: await SUGGEST[who](db, scope, q, limit) }),
});
