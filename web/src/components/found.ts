'use client';
import { useSyncExternalStore } from 'react';
import type { Found } from '@/system';
import { useParam } from '@/lib/params.ts';

// What Inbox's search last found by, for the search it answered: the reader marks them in what it opens from it.
let last: { q: string; words: readonly Found[] } = { q: '', words: [] };
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
const NONE: readonly Found[] = [];

/** Keep the words a search for `q` found by (`MailThreads.found`). */
export function keepFound(q: string, words: readonly Found[]) {
  if (last.q === q && JSON.stringify(last.words) === JSON.stringify(words)) return;
  last = { q, words };
  for (const listener of listeners) listener();
}

/** The words the search in the address found by; none without one, or before it has answered. */
export function useFound(): readonly Found[] {
  const [q] = useParam('q');
  const kept = useSyncExternalStore(
    subscribe,
    () => last,
    () => last,
  );
  return q.trim() !== '' && kept.q === q.trim() ? kept.words : NONE;
}
