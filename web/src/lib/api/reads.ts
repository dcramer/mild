import { useQuery, useQueryClient } from '@tanstack/react-query';
import { type ContactQuery, type Days, type DecisionQuery, type FactFilter, type MailThreadsQuery, api } from './endpoints.ts';
import { keys } from './keys.ts';
import { queryClientFor, readAhead, readAheadOnRest, useLoaded, usePages } from './query.ts';

/**
 * Every read the page makes, by name, each under its key (`keys`) and how often it is read again. `mailbox` narrows a
 * read to one mailbox, `''` to none; left out, it is the `Mailbox` it is drawn under.
 */

export const useSession = (mailbox?: string) => useLoaded(keys.session, (signal) => api.session(signal), 300_000, mailbox);

export const useSecurityKeys = () => useLoaded(keys.securityKeys, (signal) => api.securityKeys(signal), 300_000);

export const useAgents = () => useLoaded(keys.agents, (signal) => api.agents(signal), 60_000);

export const useAgentAsking = (query: string) =>
  useLoaded(keys.agentAsking(query), (signal) => api.agentAsking(Object.fromEntries(new URLSearchParams(query)), signal), 300_000);

/** Settings' data, which most screens draw from: read every minute, or as often as `refreshMs` where it is being changed. */
export const useManage = ({ refreshMs = 60_000, mailbox }: { refreshMs?: number; mailbox?: string } = {}) =>
  useLoaded(keys.manage, (signal) => api.manage(signal), refreshMs, mailbox);

export const useUsage = () => useLoaded(keys.usage, (signal) => api.usage(signal), 60_000);

export const useRules = () => useLoaded(keys.rules, (signal) => api.rules(signal));

export const useSuggestions = (withKept = false, fact: FactFilter | '' = '') =>
  useLoaded(keys.suggestions(withKept, fact), (signal) => api.suggestions(withKept, fact, signal));

export const useModels = (signedIn: readonly string[]) => useLoaded(keys.models(signedIn), (signal) => api.models(signal), 300_000);

/** Every mailbox's: a draft is written from any of them. */
export const useDrafts = () => useLoaded(keys.drafts, (signal) => api.drafts(signal), 60_000, '');

export const useLabelProposal = () => useLoaded(keys.labelProposal, (signal) => api.labelProposal(signal), 300_000);

/** Read from Gmail's counts, so not asked for again for a while. */
export const useMailReach = () => useLoaded(keys.mailReach, (signal) => api.mailReach(signal), 300_000);

/** What going through the newest of the inbox would take. Read from Gmail, so it is not asked for again for a while. */
export const useInboxEstimate = (reach: 'inbox' | 'recent') => useLoaded(keys.inboxEstimate(reach), (signal) => api.inboxEstimate(reach, signal), 300_000);

/** Not narrowed: a message linked to may be in a mailbox the dashboard is not narrowed to. Null `messageId` reads nothing. */
export const useMessage = (accountId: string, messageId: string | null) =>
  useLoaded(
    keys.message(accountId, messageId ?? ''),
    (signal) => (messageId === null ? Promise.resolve(null) : api.message(messageId, signal, accountId)),
    30_000,
    '',
  );

/** `''` reads nothing. */
export const useDigestPlace = (id: string) => useLoaded(keys.digest(id), (signal) => (id === '' ? Promise.resolve(null) : api.digest(id, signal)), 300_000, '');

/**
 * The text of a message opened that Inbox holds none of, read from Gmail once and kept (`/api/mail/keep`), then the message
 * read again. Its data is whether it was kept.
 */
export function useKeepOpened(accountId: string, messageId: string, wanted: boolean) {
  const client = useQueryClient();
  return useQuery({
    queryKey: [keys.keepOpened(accountId, messageId)],
    enabled: wanted,
    staleTime: Infinity,
    retry: false,
    queryFn: async () => {
      const { kept } = await api.keepOpened(accountId, messageId);
      if (kept) await client.invalidateQueries({ queryKey: [keys.message(accountId, messageId)] });
      return kept;
    },
  });
}

/** A message read ahead of a press that opens it: at once, or once the pointer or the keys rest on its row. */
export const readMessageAhead = (accountId: string, messageId: string, onRest = false) =>
  (onRest ? readAheadOnRest : readAhead)(keys.message(accountId, messageId), (signal) => api.message(messageId, signal, accountId));

/** How many messages at the top of a list are read ahead: about 40 ms of the server's time each, so not all a list draws. */
const READ_AHEAD = 10;

type Ref = { accountId: string; messageId: string };

/**
 * The top of a list (Inbox, For review) read ahead in one call, so opening any of it waits on nothing: each message is
 * kept as `useMessage` reads it. One asked for in the last minute is not asked for again, whatever came of it. Sent once
 * nothing the page asked for itself is on its way: a local Mild's database answers one query at a time, so the batch
 * would hold up what the page is waiting on as it opens.
 */
export function readTopAhead(list: readonly Ref[]): void {
  const client = queryClientFor();
  const busy = () => client.isFetching({ predicate: (query) => query.meta?.['ahead'] !== true }) > 0;
  latest = list;
  if (busy()) {
    stopWaiting ??= client.getQueryCache().subscribe(() => {
      if (busy()) return;
      stopWaiting?.();
      stopWaiting = null;
      readTopAhead(latest);
    });
    return;
  }
  const refs = list.slice(0, READ_AHEAD);
  const now = Date.now();
  const due = refs.filter(({ accountId, messageId }) => {
    const key = keys.message(accountId, messageId);
    return client.getQueryData([key]) === undefined && now - (askedAt.get(key) ?? -Infinity) > 60_000;
  });
  if (due.length === 0) return;
  for (const { accountId, messageId } of due) askedAt.set(keys.message(accountId, messageId), now);
  void api
    .messagesAhead(
      due.map((ref) => ref.messageId),
      new AbortController().signal,
    )
    .then(({ messages }) => {
      for (const detail of messages) client.setQueryData([keys.message(detail.accountId, detail.messageId)], detail, { updatedAt: now });
    })
    .catch(() => {});
}
const askedAt = new Map<string, number>();
/** The list last given, sent once the page is quiet. */
let latest: readonly Ref[] = [];
let stopWaiting: (() => void) | null = null;

/** What Mild waits on the reader for from `sender`. */
export const useSuggestion = (sender: string) => useLoaded(keys.suggestion(sender), (signal) => api.suggestion(sender, signal), 120_000);

/** Read from Gmail, so only when asked. */
export const useRuleInbox = (id: string) => useLoaded(keys.ruleInbox(id), (signal) => api.ruleInbox(id, signal), 0);

export const useRuleWaiting = (id: string) => useLoaded(keys.ruleWaiting(id), (signal) => api.ruleWaiting(id, signal));

export const useRuleUsage = (id: string) => useLoaded(keys.ruleUsage(id), (signal) => api.ruleUsage(id, signal));

export const useContacts = (query: ContactQuery) => useLoaded(keys.contacts(query), (signal) => api.contacts(query, signal), 120_000);

export const useDecisions = (query: DecisionQuery) => useLoaded(keys.decisions(query), (signal) => api.decisions(query, signal));

export const useSummary = (days: Days, label: string) => useLoaded(keys.summary(days, label), (signal) => api.summary(days, signal, label));

type Who = { address: string } | { domain: string };
const kindOf = (who: Who) => ('address' in who ? 'sender' : 'domain');
const named = (who: Who) => ('address' in who ? who.address : who.domain);
const read = (who: Who, signal: AbortSignal) => ('address' in who ? api.sender(who.address, signal) : api.domain(who.domain, signal));

/**
 * A sender's or a domain's card, which changes little while it is open. Not narrowed: a list still drawn from before
 * the mailbox was switched names senders the mailbox chosen may have no mail from.
 */
export const useWhoCard = (who: Who) => useLoaded(keys.card(kindOf(who), named(who)), (signal) => read(who, signal), 300_000, '');

export const useWhoPage = (who: Who) => useLoaded(keys.page(kindOf(who), named(who)), (signal) => read(who, signal));

/** A sender's mail under one of their names; a domain, or no name, reads nothing. */
export const useSenderUnder = (who: Who, name: string) =>
  useLoaded(keys.pageUnder(named(who), name), (signal) => ('address' in who && name !== '' ? api.sender(who.address, signal, name) : Promise.resolve(null)));

/** The subdomains of `domains` the person has mail from in any mailbox, as a rule covers; none asked for with no domains. */
export const useSubdomains = (domains: readonly string[]) =>
  useLoaded(
    keys.subdomains(domains),
    (signal) => (domains.length === 0 ? Promise.resolve({ domains: [], more: 0 }) : api.subdomains(domains, signal)),
    300_000,
    '',
  );

/** Whom the address book has for `typed`, as the search offers them; nothing under two letters. */
export const usePeople = (typed: string) =>
  useLoaded(keys.people(typed), (signal) => (typed.length < 2 ? Promise.resolve({ addresses: [] }) : api.addresses(typed, signal)), 300_000);

/** Inbox's conversations from Mild, a page at a time; `on` false reads none. `asked`: what Ask made of the search. */
export const useMailThreads = (on: boolean, query: MailThreadsQuery, asked: object) =>
  usePages(keys.mailThreads([on, query.folder ?? 'inbox', query.label, query.unread, query.q, JSON.stringify(asked)]), (before, signal) =>
    on ? api.mailThreads(query, before, signal) : Promise.resolve({ threads: [], next: null, found: [] }),
  );
