'use client';
import { eq, useLiveQuery } from '@tanstack/react-db';
import { startTransition, useDeferredValue, useEffect, useState } from 'react';
import type { useAsk } from '@/components/ask.tsx';
import type { Copied } from '@/lib/copy.ts';
import type { MailThread } from '@/lib/api/endpoints.ts';
import type { Found } from '@/system';
import { conversations, copiedKey, useWhole } from '@/lib/copy.ts';
import { useOutbox } from '@/lib/waiting.ts';
import { useStarted } from '@/lib/started.ts';
import { threadKey } from '@/lib/rows.ts';
import { useMailThreads } from '@/lib/api/reads.ts';
import type { Listed } from './listed.ts';

/** How long a narrowing of the list is kept once nothing shows it: longer than a conversation is read for. */
const LIST_KEPT_MS = 30 * 60_000;
/**
 * Conversations of the copy drawn at first, and added each time the end of the list comes near. Drawn whole, an inbox of
 * thousands froze the page for seconds at every change the copy took in.
 */
const COPY_PAGE = 100;
/** Rows drawn first, more than a screen holds: on a phone, drawing a hundred at once is most of a second before any shows. */
const FIRST_DRAWN = 30;
const NONE: readonly Found[] = [];

/** `listed` but the conversations a press took off it. */
function useLeft(hidden: ReadonlySet<string>) {
  const pressed = useOutbox().hidden;
  return (listed: readonly Listed[]) => listed.filter((t) => !hidden.has(threadKey(t)) && !pressed.has(copiedKey(t.accountId, t.threadId)));
}

/** The conversations in the inbox, drawn from the copy in this browser, and whether they are still coming. */
export function useInbox({
  on,
  label,
  unread,
  mailbox,
  hidden,
  rowOf,
}: {
  on: boolean;
  label: string;
  unread: string;
  mailbox: string;
  hidden: ReadonlySet<string>;
  rowOf: (row: Copied | MailThread) => Listed;
}) {
  const local = useStarted() && on;
  const left = useLeft(hidden);
  const [reach, setReach] = useState(COPY_PAGE);
  const copy = useLiveQuery({
    query: (from) => {
      if (!local) return undefined;
      let rows = from.from({ c: conversations() }).where(({ c }) => eq(c.inbox, true));
      if (mailbox) rows = rows.where(({ c }) => eq(c.accountId, mailbox));
      if (unread === '1') rows = rows.where(({ c }) => eq(c.unread, true));
      if (label) rows = rows.where(({ c }) => eq(c.labelId, label));
      // One past the rows drawn, to know there are more.
      return rows.orderBy(({ c }) => c.newestAt, 'desc').limit(reach + 1);
    },
    // Kept while the reader hides the list, so going back draws it as it was, the row last shown still there to take the focus.
    gcTime: LIST_KEPT_MS,
  });
  const whole = useWhole();
  // The copy hands its rows over as an urgent update, which would mount a search's or the next hundred's rows in one go:
  // deferred, React draws them in slices while the rows shown stay up.
  const deferred = useDeferredValue(copy.data);
  // Except the first rows, drawn as soon as the copy has them: deferred, anything else the page does goes first.
  const copied = deferred?.length ? deferred : copy.data;
  const reached = useDeferredValue(reach);
  // The first screen of rows, then the rest behind it.
  const [drawing, setDrawing] = useState(FIRST_DRAWN);
  const some = (copied?.length ?? 0) > 0;
  useEffect(() => {
    if (some && drawing === FIRST_DRAWN) startTransition(() => setDrawing(Infinity));
  }, [some, drawing]);
  const threads = left((copied ?? []).slice(0, Math.min(reached, drawing)).map(rowOf));
  return {
    threads,
    // An empty list is nothing only once the copy is whole, and drawn: the deferred list may still be behind it.
    waiting: !local || !copy.isReady || (threads.length === 0 && (!whole || deferred !== copy.data)),
    more: (copied?.length ?? 0) > reached && drawing > reached,
    next: () => setReach((r) => r + COPY_PAGE),
  };
}

/**
 * What a search, or what Ask made of one, found in all the mail Mild keeps, which only the server can look through, and
 * the words it found by. Asks nothing while there is none (`on`).
 */
export function useResults({
  on,
  label,
  unread,
  q,
  ask,
  hidden,
  rowOf,
}: {
  on: boolean;
  label: string;
  unread: string;
  q: string;
  ask: Pick<ReturnType<typeof useAsk>, 'query'>;
  hidden: ReadonlySet<string>;
  rowOf: (row: MailThread) => Listed;
}) {
  // Asked only once the page has started, which is when the address is read.
  const server = useStarted() && on;
  const pages = useMailThreads(server, { label, q, unread: unread === '1', ...ask.query }, ask.query);
  const left = useLeft(hidden);
  return {
    threads: left(pages.pages.flatMap((page) => page.threads).map(rowOf)),
    words: pages.pages[0]?.found ?? NONE,
    waiting: !server || pages.loading,
    more: pages.more,
    next: pages.next,
    error: pages.error,
  };
}
