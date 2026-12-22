import { applyFeedback } from '../../../../learn/feedback.ts';
import { FeedbackReply, FeedbackRequest } from '../../../types.ts';
import { named, write } from '../../route.ts';

export default write({
  path: '/api/feedback',
  body: FeedbackRequest,
  reply: FeedbackReply,
  touches: named,
  run: async ({ db, controls, now, said }, answer) => {
    // An answer pressed here is carried out on its message whether or not they have Mild on, unless it says not to.
    const result = await applyFeedback(db, { ...answer, carryOut: answer.carryOut ?? true }, now());
    // What Mild did to a message it now has a new answer for is taken back first: the label it guessed for mail
    // it asked about while on, and its change to a corrected one.
    const back = [...result.asked, ...(result.corrected === null ? [] : [result.corrected])];
    let notFixed: string | null = null;
    // The answer is saved whatever happens next; a mailbox that cannot be put right is reported, not hidden.
    try {
      for (const messageId of back) await controls?.putBack(db, answer.accountId, messageId);
    } catch (error) {
      notFixed = said(error);
    }
    // Now, not by a pass: one may be under way for minutes, and until Gmail has the change the mail is still in the inbox.
    if (result.carrying > 0) await controls?.carryOut(db, answer.accountId, answer.messageId);
    return { notFixed };
  },
});
