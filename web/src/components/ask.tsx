'use client';
import { useMutation } from '@tanstack/react-query';
import { useEffect } from 'react';
import { api } from '@/lib/api/endpoints.ts';
import { paramNow, setParams, useParam } from '@/lib/params.ts';
import { reveal } from '@/lib/reveal.ts';

const DAY = /^(\d{4})-(\d{2})-(\d{2})$/;
/** The start of a `YYYY-MM-DD` in this browser's days; null for anything else. */
const startOf = (day: string) => {
  const parts = DAY.exec(day);
  return parts ? new Date(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])).getTime() : null;
};
const today = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};
const values = (list: string) => (list === '' ? [] : list.split(','));

/**
 * Inbox's Ask: the words in the search put to the model, which answers with a filter. The filter goes into the address
 * as the list's own (who sent it, label, unread, since), each shown as a chip that clears it, and the words to
 * search for into the search, so the reader sees what the model made and changes it as any filter. What the model says
 * it could not narrow by is `said`.
 */
export function useAsk() {
  const [from] = useParam('from');
  const [domain] = useParam('domain');
  const [since, setSince] = useParam('since');
  const { mutate, reset, data, error, isPending } = useMutation({
    mutationFn: (words: string) => api.askMail(words, today()),
    networkMode: 'always',
  });
  useEffect(() => {
    window.addEventListener('popstate', reset);
    return () => window.removeEventListener('popstate', reset);
  }, [reset]);
  const said = data && ('cannot' in data ? data.cannot : data.note);
  // Clear all runs each chip's press before the next render.
  const remove = (field: 'from' | 'domain', value: string) =>
    setParams({
      [field]: values(paramNow(field))
        .filter((v) => v !== value)
        .join(','),
    });
  const sinceAt = startOf(since);
  return {
    query: { from, domain, since: sinceAt },
    narrowed: from !== '' || domain !== '' || sinceAt !== null,
    active: [
      ...values(from).map((v) => ({ label: `From: ${v}`, clear: () => remove('from', v) })),
      ...values(domain).map((v) => ({ label: `From: anyone at ${v}`, clear: () => remove('domain', v) })),
      ...(sinceAt === null
        ? []
        : [{ label: `Since ${new Date(sinceAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`, clear: () => setSince('') }]),
    ],
    said: said ? reveal(said) : null,
    busy: isPending,
    error: error?.message ?? null,
    reset,
    ask: (words: string) => {
      const here = window.location.href;
      // Editing resets the observer, so only the answer to the current search can change its filters.
      mutate(words, {
        onSuccess: (answer) => {
          if ('cannot' in answer || here !== window.location.href) return;
          const filter = reveal(answer.filter);
          setParams({
            q: (filter.words ?? []).join(' '),
            from: (filter.from ?? []).join(','),
            domain: (filter.domain ?? []).join(','),
            since: filter.since ?? '',
            label: filter.label ?? '',
            unread: filter.unread ? '1' : '',
          });
        },
      });
    },
  };
}
