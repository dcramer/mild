import type { Download, Frame, Read, Write } from './route.ts';
import accountDeleteWrite from './routes/account/delete/post.ts';
import activeWrite from './routes/active/post.ts';
import agentsRead from './routes/agents/get.ts';
import agentsAnswerWrite from './routes/agents/answer/post.ts';
import agentsAskRead from './routes/agents/ask/get.ts';
import agentsRemoveWrite from './routes/agents/remove/post.ts';
import checkWrite from './routes/check/post.ts';
import contactsRead from './routes/contacts/get.ts';
import decisionsRead from './routes/decisions/get.ts';
import digestRead from './routes/digest/get.ts';
import digestWrite from './routes/digest/post.ts';
import domainRead from './routes/domain/get.ts';
import domainSubdomainsRead from './routes/domain/subdomains/get.ts';
import evalRead from './routes/eval/get.ts';
import evalsRead from './routes/evals/get.ts';
import evalsRunWrite from './routes/evals/run/post.ts';
import examplesDeleteAllWrite from './routes/examples/delete-all/post.ts';
import examplesDeleteWrite from './routes/examples/delete/post.ts';
import examplesRead from './routes/examples/get.ts';
import feedbackWrite from './routes/feedback/post.ts';
import inboxRead from './routes/inbox/get.ts';
import inboxStartWrite from './routes/inbox/start/post.ts';
import inboxStopWrite from './routes/inbox/stop/post.ts';
import keysRead from './routes/keys/get.ts';
import keysAddStartWrite from './routes/keys/add/start/post.ts';
import keysAddWrite from './routes/keys/add/post.ts';
import keysCheckStartWrite from './routes/keys/check/start/post.ts';
import keysCheckWrite from './routes/keys/check/post.ts';
import keysRemoveWrite from './routes/keys/remove/post.ts';
import labelsAcceptWrite from './routes/labels/accept/post.ts';
import labelsAddWrite from './routes/labels/add/post.ts';
import labelsWrite from './routes/labels/post.ts';
import labelsProposalRead from './routes/labels/proposal/get.ts';
import labelsProposeWrite from './routes/labels/propose/post.ts';
import labelsRemoveWrite from './routes/labels/remove/post.ts';
import mailAskWrite from './routes/mail/ask/post.ts';
import mailChangeWrite from './routes/mail/change/post.ts';
import mailOnWrite from './routes/mail/on/post.ts';
import mailReachRead from './routes/mail/reach/get.ts';
import mailThreadRead from './routes/mail/thread/get.ts';
import mailThreadsRead from './routes/mail/threads/get.ts';
import syncRead from './routes/sync/get.ts';

import mailSendWrite from './routes/mail/send/post.ts';
import mailAddressesRead from './routes/mail/addresses/get.ts';
import mailDraftsRead from './routes/mail/drafts/get.ts';
import mailDraftsSaveWrite from './routes/mail/drafts/save/post.ts';
import mailDraftsRemoveWrite from './routes/mail/drafts/remove/post.ts';
import mailAttachmentsWrite from './routes/mail/attachments/post.ts';
import mailKeepWrite from './routes/mail/keep/post.ts';
import mailUnmuteWrite from './routes/mail/unmute/post.ts';
import mailOlderWrite from './routes/mail/older/post.ts';
import mailUploadWrite from './routes/mail/upload/post.ts';
import mailUploadPieceWrite from './routes/mail/upload/piece/post.ts';
import mailUploadRemoveWrite from './routes/mail/upload/remove/post.ts';
import mailboxPrimaryWrite from './routes/mailbox/primary/post.ts';
import mailboxRemoveWrite from './routes/mailbox/remove/post.ts';
import lookWrite from './routes/look/post.ts';
import manageRead from './routes/manage/get.ts';
import messageRead from './routes/message/get.ts';
import messagesAhead from './routes/messages/get.ts';
import messageFileDownload from './routes/message/file/download.ts';
import messageHtmlFrame from './routes/message/html/frame.ts';
import modelChatgptFinishWrite from './routes/model/chatgpt/finish/post.ts';
import modelChatgptWrite from './routes/model/chatgpt/post.ts';
import modelKeyWrite from './routes/model/key/post.ts';
import modelWrite from './routes/model/post.ts';
import modelReasoningWrite from './routes/model/reasoning/post.ts';
import modelSignoutWrite from './routes/model/signout/post.ts';
import modelsRead from './routes/models/get.ts';
import proposalsWrite from './routes/proposals/post.ts';
import rulesApplyWrite from './routes/rules/apply/post.ts';
import rulesDraftWrite from './routes/rules/draft/post.ts';
import rulesEditWrite from './routes/rules/edit/post.ts';
import rulesFilterWrite from './routes/rules/filter/post.ts';
import rulesInboxRead from './routes/rules/inbox/get.ts';
import rulesRead from './routes/rules/get.ts';
import rulesWrite from './routes/rules/post.ts';
import rulesRemoveWrite from './routes/rules/remove/post.ts';
import rulesUsageRead from './routes/rules/usage/get.ts';
import rulesWaitingRead from './routes/rules/waiting/get.ts';
import senderRead from './routes/sender/get.ts';
import standingClearWrite from './routes/standing/clear/post.ts';
import standingWrite from './routes/standing/post.ts';
import suggestionRead from './routes/suggestion/get.ts';
import suggestionsRead from './routes/suggestions/get.ts';
import summaryRead from './routes/summary/get.ts';
import undoWrite from './routes/undo/post.ts';
import usageRead from './routes/usage/get.ts';

/**
 * Every route under `/api/`, each its own module at `routes/<path>/<get|post|frame|download>.ts`. The server applies
 * the session, the scope and the write checks to all of them.
 */
export const READS: readonly Read[] = [
  agentsRead,
  agentsAskRead,
  contactsRead,
  decisionsRead,
  domainRead,
  domainSubdomainsRead,
  evalRead,
  evalsRead,
  examplesRead,
  inboxRead,
  keysRead,
  labelsProposalRead,
  mailReachRead,
  mailAddressesRead,
  mailDraftsRead,
  mailThreadRead,
  mailThreadsRead,
  syncRead,
  manageRead,
  digestRead,
  messageRead,
  messagesAhead,
  modelsRead,
  rulesRead,
  rulesInboxRead,
  rulesUsageRead,
  rulesWaitingRead,
  senderRead,
  suggestionRead,
  suggestionsRead,
  summaryRead,
  usageRead,
];
export const WRITES: readonly Write[] = [
  accountDeleteWrite,
  activeWrite,
  agentsAnswerWrite,
  agentsRemoveWrite,
  checkWrite,
  digestWrite,
  evalsRunWrite,
  examplesDeleteWrite,
  examplesDeleteAllWrite,
  feedbackWrite,
  inboxStartWrite,
  inboxStopWrite,
  keysAddStartWrite,
  keysAddWrite,
  keysCheckStartWrite,
  keysCheckWrite,
  keysRemoveWrite,
  labelsWrite,
  labelsAddWrite,
  labelsAcceptWrite,
  labelsProposeWrite,
  labelsRemoveWrite,
  lookWrite,
  mailAskWrite,
  mailChangeWrite,
  mailOnWrite,
  mailSendWrite,
  mailAttachmentsWrite,
  mailKeepWrite,
  mailUnmuteWrite,
  mailOlderWrite,
  mailDraftsSaveWrite,
  mailDraftsRemoveWrite,
  mailUploadWrite,
  mailUploadPieceWrite,
  mailUploadRemoveWrite,

  mailboxPrimaryWrite,
  mailboxRemoveWrite,
  modelWrite,
  modelChatgptWrite,
  modelChatgptFinishWrite,
  modelKeyWrite,
  modelReasoningWrite,
  modelSignoutWrite,
  proposalsWrite,
  rulesWrite,
  rulesApplyWrite,
  rulesDraftWrite,
  rulesEditWrite,
  rulesFilterWrite,
  rulesRemoveWrite,
  standingClearWrite,
  standingWrite,
  undoWrite,
];
export const FRAMES: readonly Frame[] = [messageHtmlFrame];
export const DOWNLOADS: readonly Download[] = [messageFileDownload];
