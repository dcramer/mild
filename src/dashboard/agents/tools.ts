import { z } from 'zod';
import type { Scope } from '../../store/agents.ts';
import type { Read, Write } from '../api/route.ts';
import decisionsRead from '../api/routes/decisions/get.ts';
import domainRead from '../api/routes/domain/get.ts';
import feedbackWrite from '../api/routes/feedback/post.ts';
import labelsAddWrite from '../api/routes/labels/add/post.ts';
import labelsWrite from '../api/routes/labels/post.ts';
import labelsRemoveWrite from '../api/routes/labels/remove/post.ts';
import mailChangeWrite from '../api/routes/mail/change/post.ts';
import mailKeepWrite from '../api/routes/mail/keep/post.ts';
import mailOlderWrite from '../api/routes/mail/older/post.ts';
import mailThreadRead from '../api/routes/mail/thread/get.ts';
import mailThreadsRead from '../api/routes/mail/threads/get.ts';
import manageRead from '../api/routes/manage/get.ts';
import messageRead from '../api/routes/message/get.ts';
import proposalsWrite from '../api/routes/proposals/post.ts';
import rulesApplyWrite from '../api/routes/rules/apply/post.ts';
import rulesEditWrite from '../api/routes/rules/edit/post.ts';
import rulesRead from '../api/routes/rules/get.ts';
import rulesWrite from '../api/routes/rules/post.ts';
import rulesRemoveWrite from '../api/routes/rules/remove/post.ts';
import senderRead from '../api/routes/sender/get.ts';
import standingClearWrite from '../api/routes/standing/clear/post.ts';
import standingWrite from '../api/routes/standing/post.ts';
import suggestionsRead from '../api/routes/suggestions/get.ts';
import summaryRead from '../api/routes/summary/get.ts';
import undoWrite from '../api/routes/undo/post.ts';
import { ManageState, Suggestions } from '../types.ts';

/**
 * What an agent can do: some of the dashboard's own routes, so each is held to the same checks and does the same thing.
 * Left out on purpose, for the person alone: sending and drafts, turning Mild or Inbox on or off, Gmail filters, models and
 * their sign-ins, security keys, other agents, and removing a mailbox or the account.
 */
interface Tool {
  name: string;
  description: string;
  /** What `route` takes, as an agent is told it. */
  input: z.ZodObject;
  /** The input as `route` takes it, where that differs. */
  ask?: (input: Record<string, unknown>) => Record<string, unknown>;
  /** The one it needs: an agent without it is never offered the tool. */
  scope: Scope;
  /**
   * Only while Inbox is on (`true`) or off (`false`), as the dashboard's own screens are: off, mail is worked through as
   * suggestions, and Mild has the text only of what it read lately; on, it has a copy to list, search and archive from.
   */
  inbox?: boolean;
  route: { read: Read; reply?: z.ZodType } | { write: Write };
}

const mailbox = z.string().optional().describe('Only this mailbox of theirs, by its accountId. Left out: all of them.');
const days = z.enum(['1', '7', '30', '90']).optional().describe('How many days back. 7 if left out.');

const RULE =
  'Conditions in `match` all hold at once; the values of one are alternatives. `fromDomain` takes in no subdomain it does not name. Say what the mail is (`label`), what happens to it (`disposition`), or what happens once it is given a label (`whenLabel` with `disposition`). `when` is a condition in plain words that a model checks, at a cost per message.';

const TOOLS: Tool[] = [
  {
    name: 'get_status',
    description:
      'Their mailboxes, labels and what Mild does with each, whether Mild and Inbox are on, how many messages wait for their answer, and any problems.',
    input: z.object({}),
    scope: 'read',
    route: {
      read: manageRead,
      reply: ManageState.pick({ active: true, mail: true, activity: true, labels: true, waiting: true, digest: true, spent: true }).extend({
        accounts: z.array(
          z.object({ id: z.string(), email: z.string(), lastSyncedAt: z.number().nullable(), checkedAt: z.number().nullable(), primary: z.boolean() }),
        ),
      }),
    },
  },
  {
    name: 'get_summary',
    description: 'Totals over a period: messages, what decided them, what was done, cost, top senders, and how often Mild was right by label.',
    input: z.object({ days, mailbox, label: z.string().optional().describe('Count this label’s mail in each day, by label id.') }),
    scope: 'read',
    route: { read: summaryRead },
  },
  {
    name: 'list_suggestions',
    description: 'Mail waiting for their answer, with what Mild thinks each message is, and the rules Mild proposes.',
    input: z.object({ mailbox, includeKept: z.boolean().optional().describe('Also mail Mild would leave in the inbox.') }),
    ask: ({ includeKept, ...rest }) => ({ ...rest, ...(includeKept ? { kept: '1' } : {}) }),
    inbox: false,
    scope: 'read',
    route: { read: suggestionsRead },
  },
  {
    name: 'search_mail',
    description:
      'List or search conversations, newest first, 50 at a time. Without a folder or q: the inbox. Finds only mail in the copy Mild keeps; search_older_mail goes beyond it.',
    input: z.object({
      q: z
        .string()
        .max(200)
        .optional()
        .describe(
          'Words, all of which must match, and Gmail’s operators: from: to: subject: filename: "a phrase" OR -word in: is:unread has:attachment after: before: newer_than: label:',
        ),
      folder: z.enum(['archived', 'sent', 'spam']).optional(),
      label: z.string().optional().describe('Label id.'),
      unread: z.boolean().optional(),
      before: z.string().optional().describe('`next` of the page before, for the one after it.'),
      mailbox,
    }),
    ask: ({ unread, ...rest }) => ({ ...rest, ...(unread ? { unread: '1' } : {}) }),
    inbox: true,
    scope: 'read',
    route: { read: mailThreadsRead },
  },
  {
    name: 'read_conversation',
    description: 'The messages of one conversation, oldest first, without their text. read_message has the text.',
    input: z.object({ threadId: z.string(), accountId: z.string() }),
    ask: ({ threadId, accountId }) => ({ thread: threadId, account: accountId }),
    inbox: true,
    scope: 'read',
    route: { read: mailThreadRead },
  },
  {
    name: 'read_message',
    description:
      'One message: its text where Mild holds it (body, else null), headers, what Mild checked about it, its sender, and every decision and change Mild made, with the reasons. Does not mark it read.',
    input: z.object({ messageId: z.string(), accountId: z.string() }),
    ask: ({ messageId, accountId }) => ({ id: messageId, account: accountId }),
    scope: 'read',
    route: { read: messageRead },
  },
  {
    name: 'search_older_mail',
    description: 'Ask Gmail for a search beyond the copy Mild keeps, a page at a time. It uses their Gmail quota, so try search_mail first.',
    input: mailOlderWrite.body as z.ZodObject,
    inbox: true,
    scope: 'read',
    route: { write: mailOlderWrite },
  },
  {
    name: 'fetch_text',
    description: 'Fetch a message’s text from Gmail where read_message had none, and keep it. Then read it with read_message.',
    input: mailKeepWrite.body as z.ZodObject,
    inbox: true,
    scope: 'read',
    route: { write: mailKeepWrite },
  },
  {
    name: 'list_proposals',
    description: 'The rules Mild proposes, from what they have been doing with their mail.',
    input: z.object({ mailbox }),
    inbox: true,
    scope: 'read',
    route: { read: suggestionsRead, reply: Suggestions.pick({ proposals: true }) },
  },
  {
    name: 'list_decisions',
    description: 'What Mild decided about each message and why, newest first, and whether it was done in Gmail.',
    input: z.object({
      days,
      status: z
        .enum(['suggested', 'done', 'undone', 'changed'])
        .optional()
        .describe('suggested: not done, for them to answer. changed: done in Gmail, tried, or about to be.'),
      q: z.string().optional().describe('Words in the sender or subject.'),
      label: z.string().optional().describe('Label id.'),
      limit: z.int().positive().max(200).optional().describe('50 if left out.'),
      offset: z.int().nonnegative().optional(),
      mailbox,
    }),
    scope: 'read',
    route: { read: decisionsRead },
  },
  {
    name: 'list_rules',
    description: 'Every rule: its conditions, what it does, how often it matched, and its Gmail filter.',
    input: z.object({ mailbox }),
    scope: 'read',
    route: { read: rulesRead },
  },
  {
    name: 'look_up_sender',
    description: 'What Mild knows of one address: how much they send, whether the person has written to them, rules about them, and their recent mail.',
    input: z.object({ address: z.string() }),
    scope: 'read',
    route: { read: senderRead },
  },
  {
    name: 'look_up_domain',
    description: 'The same for everyone at a domain, with who writes from it.',
    input: z.object({ domain: z.string() }),
    scope: 'read',
    route: { read: domainRead },
  },
  {
    name: 'answer_message',
    description:
      'Say what one message is, as their own answer: it corrects Mild, teaches it, and is carried out in Gmail unless carryOut is false. Only for a message they told you about, since their answers outrank everything Mild learns.',
    input: feedbackWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: feedbackWrite },
  },
  {
    name: 'change_mail',
    description: 'Archive, mark as spam, mark read or unread, or mute messages in the inbox. Answers with the changes’ ids, for undo_change.',
    input: mailChangeWrite.body as z.ZodObject,
    inbox: true,
    scope: 'change',
    route: { write: mailChangeWrite },
  },
  {
    name: 'undo_change',
    description: 'Take back one change made in Gmail, by its id (actionId in list_decisions, or from change_mail).',
    input: undoWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: undoWrite },
  },
  {
    name: 'add_rule',
    description: `Add a rule for new mail and mail waiting for an answer. One with exactly the same conditions is replaced. ${RULE}`,
    input: rulesWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: rulesWrite },
  },
  {
    name: 'edit_rule',
    description: `Replace what a rule matches and says: what is left out is taken off it. ${RULE}`,
    input: rulesEditWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: rulesEditWrite },
  },
  {
    name: 'remove_rule',
    description: 'Remove a rule and its Gmail filter.',
    input: rulesRemoveWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: rulesRemoveWrite },
  },
  {
    name: 'apply_rule',
    description: 'Apply a rule to the mail already in the inbox, in Gmail, even while Mild is off.',
    input: rulesApplyWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: rulesApplyWrite },
  },
  {
    name: 'dismiss_proposal',
    description: 'Turn down a rule Mild proposes (`proposals`, by id).',
    input: proposalsWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: proposalsWrite },
  },
  {
    name: 'add_labels',
    description:
      'Add labels: a name, what mail each is for in words a model judges by, and what Mild does with it. A label should be narrow enough that one action fits all its mail.',
    input: labelsAddWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: labelsAddWrite },
  },
  {
    name: 'edit_label',
    description: 'Change a label’s name, description or action. What is left out stays.',
    input: labelsWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: labelsWrite },
  },
  {
    name: 'remove_label',
    description: 'Remove a label and every rule that names it.',
    input: labelsRemoveWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: labelsRemoveWrite },
  },
  {
    name: 'set_standing',
    description:
      'Trust (always in the inbox), make unwanted (always archived) or block (always spam) exactly one address or one domain. `theirs` in the answer: a rule of theirs says more, and nothing was changed.',
    input: standingWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: standingWrite },
  },
  {
    name: 'clear_standing',
    description: 'Take back the standing of an address or a domain.',
    input: standingClearWrite.body as z.ZodObject,
    scope: 'change',
    route: { write: standingClearWrite },
  },
];

/** Those an agent with `scopes` may use, in the mode each is for. */
export const toolsFor = (scopes: readonly Scope[]): readonly Tool[] => TOOLS.filter((tool) => scopes.includes(tool.scope));
