'use client';
import { useState } from 'react';
import { rememberSearch } from '@/components/search-suggestions.tsx';
import { type MailThread, api } from '@/lib/api/endpoints.ts';
import { Button, Failure, type Found } from '@/system';
import { useHands } from './hands.ts';
import { type Listed, newest } from './listed.ts';
import { Results } from './results.tsx';

const nothing = () => {};

/**
 * Under what Inbox found for `q`, a press that asks Gmail for the same in mail older than Inbox keeps the text of, a page
 * at a time, as Gmail lists it. What it lists only opens: opening one reads it whole once and keeps it. Drawn again from the
 * start for each search (its parent keys it by `q`).
 */
export function OlderMail({ q, words, rowOf }: { q: string; words: readonly Found[]; rowOf: (row: MailThread) => Listed }) {
  const [found, setFound] = useState<{ threads: MailThread[]; next: Record<string, string> | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const threads = (found?.threads ?? []).map(rowOf);
  const refs = threads.map((t) => ({ ...newest(t), subject: t.subject, threadId: t.threadId }));
  const { hands } = useHands({ threads, refs, press: nothing, block: nothing, opened: () => rememberSearch(q) });
  const ask = async () => {
    setBusy(true);
    setError(null);
    try {
      const page = await api.older(q, found?.next ?? null);
      setFound((was) => ({ threads: [...(was?.threads ?? []), ...page.threads], next: page.next }));
    } catch (failed) {
      setError(failed instanceof Error ? failed.message : String(failed));
    } finally {
      setBusy(false);
    }
  };
  const more = found === null || found.next !== null;
  return (
    <div className="flex flex-col gap-3">
      {threads.length > 0 ? (
        <Results threads={threads} words={words} hands={hands} where title="Older, in Gmail" />
      ) : found ? (
        <p className="px-(--gutter) text-muted-foreground">Gmail has nothing older that matches.</p>
      ) : null}
      <Failure>{error}</Failure>
      {more ? (
        <div className="px-(--gutter)">
          <Button variant="quiet" className="-ml-3" busy={busy} onClick={() => void ask()}>
            {found === null ? 'Search older mail in Gmail' : 'More from Gmail'}
          </Button>
        </div>
      ) : null}
    </div>
  );
}
