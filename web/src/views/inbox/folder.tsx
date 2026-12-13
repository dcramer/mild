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
import { Empty, type Found, Heads, ListView, More, Note, Table, Th, TrGroup, useNow } from '@/system';
import { useHands } from './hands.ts';
import { byPeriod, newest, useRows } from './listed.ts';
import { ThreadRow } from './thread-row.tsx';

const NO_LABELS: readonly AnswerLabel[] = [];
const NONE: readonly Found[] = [];
const nothing = () => {};

const EMPTY: Record<MailFolder, string> = { archived: 'Nothing is archived.', sent: 'Nothing sent.', spam: 'Nothing is in spam.' };

/**
 * Archive, Sent or Spam: the conversations Mild keeps there, newest first, read from Mild, since the copy in this
 * browser holds the inbox alone. A search looks through this place only. Rows open and do nothing else.
 */
export function FolderView({ folder, loading }: { folder: MailFolder; loading: ReactNode }) {
  const manage = useManage();
  const on = manage.data?.mail === true;
  const [search, setSearch, submit] = useSearch(250);
  const [query] = useParam('q');
  const q = query.trim();
  const started = useStarted();
  const pages = useMailThreads(on && started, { folder, label: '', q, unread: false, from: '', domain: '', since: null }, {});
  const { rowOf } = useRows(manage.data);
  const threads = pages.pages.flatMap((page) => page.threads).map(rowOf);
  const refs = threads.map((t) => ({ ...newest(t), subject: t.subject, threadId: t.threadId }));
  const periods = byPeriod(threads, useNow());
  const { hands } = useHands({ threads, refs, press: nothing, block: nothing });
  const found = pages.pages[0]?.found ?? NONE;
  useEffect(() => keepFound(q, found), [q, found]);

  if (manage.data && !on) return <InboxOff />;
  const waiting = !manage.data || !started || pages.loading;
  const placeholder = q ? null : loading;
  return (
    <ListView
      search={{
        value: search,
        onChange: setSearch,
        onSubmit: submit,
        placeholder: `Search ${folder === 'archived' ? 'archive' : folder}`,
        ...(q && !pages.error ? { results: { waiting, total: threads.length, more: pages.more } } : {}),
      }}
    >
      {folder === 'spam' ? (
        <Note>
          <p>Mail you or Mild marked as spam. What Gmail puts straight in spam is not kept here.</p>
        </Note>
      ) : null}
      {pages.error ? <ErrorNote message={pages.error} /> : null}
      {pages.error && threads.length === 0 ? null : waiting ? (
        placeholder
      ) : threads.length === 0 ? (
        <Empty>{q === '' ? EMPTY[folder] : 'No mail matches.'}</Empty>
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
                  <ThreadRow key={threadKey(thread)} thread={thread} labels={NO_LABELS} selected={false} begun={false} hands={hands} found={found} still />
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
