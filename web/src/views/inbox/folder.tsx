'use client';
import { type ReactNode, useEffect } from 'react';
import type { AnswerLabel } from '@/components/answer.tsx';
import { ErrorNote } from '@/components/bits.tsx';
import { InboxOff } from '@/components/inbox-switch.tsx';
import type { MailFolder } from '@/lib/api/endpoints.ts';
import { useManage, useMailThreads } from '@/lib/api/reads.ts';
import { useParam, useSearch } from '@/lib/params.ts';
import { keepFound } from '@/components/found.ts';
import { threadKey } from '@/lib/rows.ts';
import { useStarted } from '@/lib/started.ts';
import { SEARCHES } from '@/lib/searches.ts';
import { Empty, type Found, Heads, ListView, More, Note, Table, Th, TrGroup, useNow } from '@/system';
import { useHands } from './hands.ts';
import { byPeriod, newest, useRows } from './listed.ts';
import { Results } from './results.tsx';
import { ThreadRow } from './thread-row.tsx';

const NO_LABELS: readonly AnswerLabel[] = [];
const NONE: readonly Found[] = [];
const nothing = () => {};

const PLACE: Record<MailFolder, string> = { archived: 'Archive', sent: 'Sent', spam: 'Spam' };
const EMPTY: Record<MailFolder, string> = { archived: 'Nothing is archived.', sent: 'Nothing sent.', spam: 'Nothing is in spam.' };

/**
 * Archive, Sent or Spam: the conversations Mild keeps there, newest first, read from Mild, since the copy in this
 * browser holds the inbox alone. A search looks through this place only. Rows open and do nothing else.
 */
export function FolderView({ folder, loading }: { folder: MailFolder; loading: ReactNode }) {
  const manage = useManage();
  const on = manage.data?.mail === true;
  const [search, setSearch, submit] = useSearch(250);
  const [asked] = useParam('q');
  const q = asked.trim();
  const started = useStarted();
  const query = { folder, label: '', unread: false, from: '', domain: '', since: null } as const;
  const pages = useMailThreads(on && started, { ...query, q: '' }, {});
  const results = useMailThreads(on && started && q !== '', { ...query, q }, {});
  const { rowOf } = useRows(manage.data);
  const threads = pages.pages.flatMap((page) => page.threads).map(rowOf);
  const matched = results.pages.flatMap((page) => page.threads).map(rowOf);
  // What the rows open and the reader goes through: what a search found is over the list, which is out of reach.
  const reached = q ? matched : threads;
  const refs = reached.map((t) => ({ ...newest(t), subject: t.subject, threadId: t.threadId }));
  const periods = byPeriod(threads, useNow());
  const { hands } = useHands({ threads: reached, refs, press: nothing, block: nothing });
  const words = results.pages[0]?.found ?? NONE;
  useEffect(() => keepFound(q, words), [q, words]);

  if (manage.data && !on) return <InboxOff />;
  const waiting = !manage.data || !started || pages.loading;
  const looking = !manage.data || !started || results.loading;
  return (
    <ListView
      search={{
        value: search,
        onChange: setSearch,
        onSubmit: submit,
        placeholder: SEARCHES[folder === 'archived' ? 'archive' : folder].placeholder,
      }}
      found={
        q
          ? {
              place: PLACE[folder],
              waiting: looking,
              total: matched.length,
              more: results.more,
              error: results.error,
              rows: looking ? null : (
                <>
                  {matched.length > 0 ? <Results threads={matched} words={words} hands={hands} /> : null}
                  {results.more ? <More onReach={results.next} /> : null}
                </>
              ),
            }
          : null
      }
    >
      {folder === 'spam' ? (
        <Note>
          <p>Mail you or Mild marked as spam. What Gmail puts straight in spam is not kept here.</p>
        </Note>
      ) : null}
      {pages.error ? <ErrorNote message={pages.error} /> : null}
      {pages.error && threads.length === 0 ? null : waiting ? (
        loading
      ) : threads.length === 0 ? (
        <Empty>{EMPTY[folder]}</Empty>
      ) : (
        <>
          <Table dense>
            <Heads>
              <Th>From</Th>
              <Th phone="hide">Subject</Th>
              <Th phone="hide">Received</Th>
            </Heads>
            {periods.map(({ title, rows }) => (
              <tbody key={title ?? ''}>
                {title ? <TrGroup title={title} span={3} /> : null}
                {rows.map((thread) => (
                  <ThreadRow key={threadKey(thread)} thread={thread} labels={NO_LABELS} selected={false} begun={false} hands={hands} still />
                ))}
              </tbody>
            ))}
          </Table>
          {pages.more ? <More onReach={pages.next} /> : null}
        </>
      )}
    </ListView>
  );
}
