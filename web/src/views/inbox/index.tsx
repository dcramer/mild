'use client';
import { ArchiveIcon, BanIcon, BellOffIcon, MailIcon, MailOpenIcon, ShieldAlertIcon } from 'lucide-react';
import { type ReactNode, useContext, useEffect } from 'react';
import { RuleDialog } from '@/components/rule-dialog.tsx';
import { standingStart } from '@/lib/rule-start.ts';
import type { AnswerLabel } from '@/components/answer.tsx';
import { ErrorNote } from '@/components/bits.tsx';
import { useAsk } from '@/components/ask.tsx';
import { InboxOff } from '@/components/inbox-switch.tsx';
import { useAnswersBegun } from '@/components/drafts.tsx';
import { useMailPress } from '@/components/mail.tsx';
import { useShown } from '@/lib/telemetry.ts';
import { Mailbox } from '@/lib/narrowed.ts';
import { useHidden } from '@/components/action.ts';
import { inboxFirst } from '@/lib/words.ts';
import { proposalKey, threadKey } from '@/lib/rows.ts';
import { setParams, useParam, useSearch } from '@/lib/params.ts';
import { keepFound } from '@/components/found.ts';
import { rememberSearch, useSearchSuggestions } from '@/components/search-suggestions.tsx';
import {
  Ago,
  Check,
  Empty,
  PullToRefresh,
  Failure,
  FilterGroup,
  Heads,
  ListView,
  More,
  Note,
  Table,
  Td,
  Th,
  TrGroup,
  useNow,
  Loading,
  Blank,
  OnPhone,
} from '@/system';
import { useManage, useSuggestions, readTopAhead } from '@/lib/api/reads.ts';
import { useFreshness } from '@/components/status.tsx';
import { checkGmail, lastChecked } from '@/lib/check.ts';
import { useConversations } from './conversations.ts';
import { useHands } from './hands.ts';
import { type Listed, byPeriod, newest, useRows } from './listed.ts';
import { ProposalRow } from './proposal-row.tsx';
import { OlderMail } from './older.tsx';
import { ThreadRow } from './thread-row.tsx';

const NO_LABELS: readonly AnswerLabel[] = [];

/** Inbox: the conversations in the inbox, as a mail app lists them, with what Mild thinks of each; a search looks through all the mail Mild keeps. */
export function InboxView({ loading: loadingRows }: { loading: ReactNode }) {
  const manage = useManage();
  // The list follows the address, which follows the box once typing pauses.
  const [typed, setTyped, submit] = useSearch(250);
  const [search] = useParam('q');
  const [label, setLabel] = useParam('label');
  const [unread, setUnread] = useParam('unread');
  // Rules Mild proposes, at the top of the inbox: For review is not a section of its own while Inbox is on.
  const suggestions = useSuggestions();
  const q = search.trim();
  const ask = useAsk();
  const on = manage.data?.mail === true;
  const mailbox = useContext(Mailbox);
  const hidden = useHidden();
  const labels = manage.data?.labels ?? NO_LABELS;
  const { names, rowOf } = useRows(manage.data);
  const begun = useAnswersBegun();
  const list = useConversations({ on, label, unread, q, ask, mailbox, hidden, rowOf });
  const { local, threads } = list;
  const mail = useMailPress();
  // The label each row shows, with its own action: Archive and Spam give it, however sure Mild was.
  const labelled = (rows: readonly Listed[]) =>
    rows.map((t) => {
      const label = labels.find((l) => l.id === t.thinks?.labelId);
      return { ...t, label: label ? { name: label.name, does: label.disposition } : null };
    });
  const press = (rows: readonly Listed[], what: 'archive' | 'spam' | 'read' | 'unread' | 'mute', then?: () => void) => mail.press(labelled(rows), what, then);
  const block = (rows: readonly Listed[], then?: () => void) => mail.block(labelled(rows), then);
  const { ruling, stopRuling } = mail;
  const proposals = (suggestions.data?.proposals ?? []).filter((p) => !hidden.has(proposalKey(p)));
  const now = useNow();
  const periods = byPeriod(threads, now);
  const refs = threads.map((t) => ({ ...newest(t), subject: t.subject, threadId: t.threadId }));
  useEffect(() => readTopAhead(refs));
  useEffect(() => keepFound(q, list.found), [q, list.found]);
  const offered = useSearchSuggestions(typed);
  const { selected, setSelected, hands } = useHands({ threads, refs, press, block, opened: () => rememberSearch(q) });
  const chosen = threads.filter((t) => selected.has(threadKey(t)));
  const act = (what: 'archive' | 'spam' | 'read' | 'unread' | 'mute') => press(chosen, what, () => setSelected(new Set()));

  const checked = lastChecked(manage.data?.accounts ?? []);
  const { late } = useFreshness(manage.data?.accounts ?? []);
  const searching = q !== '' || ask.narrowed;
  const waiting = list.waiting || !manage.data || ask.busy;
  useShown('Inbox rows', !waiting, { rows: threads.length, from: local ? 'copy' : 'server' });

  if (manage.data && !on) return <InboxOff />;

  const placeholder = searching ? null : loadingRows;
  const narrowed = label !== '' || unread === '1';
  return (
    <PullToRefresh
      onRefresh={async () => (await checkGmail(), 'Up to date')}
      busy="Checking Gmail"
      look={late}
      idle={
        checked === null ? (
          'Pull to check Gmail'
        ) : (
          <>
            {late ? 'Last checked' : 'Checked'} <Ago at={checked} />
          </>
        )
      }
    >
      <ListView
        search={{
          value: typed,
          onChange: (text) => {
            ask.reset();
            setTyped(text);
          },
          onSubmit: () => {
            ask.reset();
            submit();
          },
          onExit: () => {
            ask.reset();
            setTyped('');
            if (ask.narrowed) setParams({ from: '', domain: '', since: '' });
          },
          placeholder: 'Search mail',
          ask: {
            onAsk: () => {
              submit();
              ask.ask(typed.trim());
            },
            busy: ask.busy,
          },
          ...(searching && !list.error ? { results: { waiting, total: threads.length, more: list.more } } : {}),
          suggestions: offered,
        }}
        filters={{
          active: [
            ...(label === '' ? [] : [{ label: `Label: ${names.get(label) ?? label}`, clear: () => setLabel('') }]),
            ...(unread === '1' ? [{ label: 'Unread', clear: () => setUnread('') }] : []),
            ...ask.active,
          ],
          panel: (
            <>
              <FilterGroup label="Label" value={label} options={[['', 'Any'] as const, null, ...inboxFirst(names)]} onChange={setLabel} />
              <Check checked={unread === '1'} onChange={(next) => setUnread(next ? '1' : '')}>
                Unread
              </Check>
            </>
          ),
        }}
        selected={{
          count: chosen.length,
          clear: () => setSelected(new Set()),
          all: { total: threads.length, select: () => setSelected(new Set(threads.map(threadKey))) },
          actions: [
            { label: 'Archive', key: 'Shift+e', onPress: () => act('archive') },
            { label: 'Spam', key: '!', onPress: () => act('spam') },
            { label: chosen.length === 1 ? 'Block sender' : 'Block senders', key: 'Shift+b', onPress: () => block(chosen, () => setSelected(new Set())) },
            { label: 'Mute', key: 'Shift+m', onPress: () => act('mute') },
            { label: 'Mark read', key: 'Shift+i', onPress: () => act('read'), tucked: true },
            { label: 'Mark unread', key: 'Shift+u', onPress: () => act('unread'), tucked: true },
          ],
          thumbs: [
            { label: 'Archive', icon: <ArchiveIcon />, onPress: () => act('archive') },
            { label: 'Mute', icon: <BellOffIcon />, onPress: () => act('mute') },
            chosen.some((t) => t.unread)
              ? { label: 'Read', icon: <MailOpenIcon />, onPress: () => act('read') }
              : { label: 'Unread', icon: <MailIcon />, onPress: () => act('unread') },
            { label: 'Spam', icon: <ShieldAlertIcon />, onPress: () => act('spam') },
            { label: 'Block', icon: <BanIcon />, onPress: () => block(chosen, () => setSelected(new Set())) },
          ],
        }}
      >
        {ruling ? <RuleDialog labels={labels} start={standingStart({ address: ruling }, 'blocked')} onClose={stopRuling} /> : null}
        {list.error ? <ErrorNote message={list.error} /> : null}
        <Failure>{ask.error}</Failure>
        {ask.said ? (
          <Note>
            <p>{ask.said}</p>
          </Note>
        ) : null}
        {list.error && threads.length === 0 ? null : waiting ? (
          placeholder
        ) : threads.length === 0 ? (
          <Empty>{searching ? 'No mail matches.' : narrowed ? 'Nothing in your inbox matches.' : 'Nothing is in your inbox.'}</Empty>
        ) : (
          <>
            <Table keys dense>
              <Heads>
                <Th phone="hide">Select</Th>
                <Th>From</Th>
                <Th phone="hide">Subject</Th>
                <Th phone="hide">Received</Th>
              </Heads>
              {/* Not something the search found. */}
              {proposals.length > 0 && q === '' && !ask.narrowed ? (
                <tbody className="phone:[html:has([data-searching])_&]:hidden">
                  {proposals.map((p) => (
                    <ProposalRow key={p.id} proposal={p} labels={labels} />
                  ))}
                </tbody>
              ) : null}
              {periods.map(({ title, rows }) => (
                <tbody key={title ?? ''}>
                  {title ? <TrGroup title={title} span={4} /> : null}
                  {rows.map((thread) => (
                    <ThreadRow
                      key={threadKey(thread)}
                      thread={thread}
                      labels={labels}
                      selected={selected.has(threadKey(thread))}
                      begun={thread.messageIds.some((id) => begun?.has(id))}
                      hands={hands}
                      found={list.found}
                    />
                  ))}
                </tbody>
              ))}
            </Table>
            {list.more ? <More onReach={list.next} /> : null}
          </>
        )}
        {/* What Inbox keeps the text of is searched first; Gmail is asked for what is older only once that has run out. */}
        {q !== '' && q === typed.trim() && !waiting && !list.error && !list.more && manage.data?.mailWindow !== 'all' ? (
          <OlderMail key={q} q={q} words={list.found} rowOf={rowOf} />
        ) : null}
      </ListView>
    </PullToRefresh>
  );
}

/** Inbox's rows while they load. */
export function InboxLoading() {
  return (
    <Loading dense>
      <Td phone="hide" className="w-px">
        <Blank className="size-3.5" />
      </Td>
      <Td className="max-w-0 md:w-[18%] md:min-w-40">
        <Blank />
        <OnPhone>
          <span className="w-full text-base">
            <Blank />
          </span>
          <Blank />
        </OnPhone>
      </Td>
      <Td phone="hide" className="max-w-0 md:w-full">
        <Blank />
      </Td>
      <Td phone="hide" num>
        <Blank word />
      </Td>
    </Loading>
  );
}
