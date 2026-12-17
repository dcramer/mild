import { z } from 'zod';
import { suggestAddresses } from '../../../../queries/addresses.ts';
import { suggestSenders } from '../../../../queries/contacts.ts';
import { AddressSuggestion } from '../../../../types.ts';
import { ok, read } from '../../../route.ts';

/** Whom to suggest as an address is typed (`q`): whom the person may write to, or with `who=senders`, for a rule, whom they have mail from. */
export default read({
  path: '/api/mail/addresses',
  query: z.object({ q: z.string().max(200), who: z.enum(['senders']).optional(), limit: z.coerce.number().int().positive().max(20).catch(8) }),
  reply: z.object({ addresses: z.array(AddressSuggestion) }),
  run: async ({ db }, scope, { q, who, limit }) => ok({ addresses: await (who === 'senders' ? suggestSenders : suggestAddresses)(db, scope, q, limit) }),
});
