import { z } from 'zod';
import { Refusal } from '../../../../../refusal.ts';
import { accountId, named, text, write } from '../../../route.ts';

/** Read a message the person opened whose text Inbox does not hold, once, and keep it. */
export default write({
  path: '/api/mail/keep',
  body: z.strictObject({ accountId, messageId: text() }),
  reply: z.object({ kept: z.boolean() }),
  touches: named,
  run: async ({ db, controls }, message) => {
    if (!controls) throw new Refusal('This dashboard cannot read mail.');
    return { kept: await controls.keepOpened(db, message) };
  },
});
