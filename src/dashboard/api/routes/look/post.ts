import { z } from 'zod';
import { nothing, write } from '../../route.ts';
import { Refusal } from '../../../../refusal.ts';

/**
 * The page's refresh: Gmail looked at now, each mailbox at most once a minute. `passing`: the mailboxes a pass was begun
 * over, which the page waits on until their `checkedAt` (Settings' data) is past `at`, Mild's clock at the press.
 */
export default write({
  path: '/api/look',
  body: nothing,
  reply: z.object({ passing: z.array(z.string()), at: z.number() }),
  touches: () => 'anyone',
  run: async ({ controls, db, now }) => {
    if (!controls) throw new Refusal('Only the dashboard is running here, so there is nothing to check with.');
    const at = now();
    return { passing: await controls.lookNow(db), at };
  },
});
