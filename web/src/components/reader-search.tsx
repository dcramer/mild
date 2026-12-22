'use client';
import { useState } from 'react';
import { useSearchSuggestions } from '@/components/search-suggestions.tsx';
import { setParams, useGo, useParam } from '@/lib/params.ts';
import { SEARCHES } from '@/lib/searches.ts';
import { ReaderSearch } from '@/system';

const searchOf = (section: string): { placeholder: string; also?: Record<string, string> } | null =>
  Object.hasOwn(SEARCHES, section) ? SEARCHES[section as keyof typeof SEARCHES] : null;

/**
 * The search over an open message: the one of the list it was opened from, or Inbox's where that has none (a sender's
 * page), and nothing where neither is. What it finds has a history entry of its own, so Back returns to the message.
 */
export function SearchFromReader({ section, inbox, onLeave, onBack }: { section: string; inbox: boolean; onLeave: () => void; onBack: () => void }) {
  const [q] = useParam('q');
  const [typed, setTyped] = useState<string | null>(null);
  const go = useGo();
  const here = searchOf(section);
  const search = here ?? (inbox ? searchOf('inbox') : null);
  const value = typed ?? q;
  const mail = !here || section === 'inbox';
  const suggestions = useSearchSuggestions(mail ? value : '');
  if (!search) return null;
  const submit = (asked = value) => {
    const words = asked.trim();
    setTyped(null);
    if (words === '') return;
    // What it was opened from found just this.
    if (here && words === q) return onBack();
    if (!here) return go(`/inbox?q=${encodeURIComponent(words)}`);
    onLeave();
    // Who and when the last AI search narrowed to is no part of this one, and nothing here shows it.
    const narrowed = { from: '', domain: '', since: '' };
    setParams({ message: '', thread: '', proposal: '', compose: '', answering: '', ...narrowed, ...search.also, q: words }, { state: { search: true } });
  };
  return (
    <ReaderSearch
      search={{ value, onChange: setTyped, onSubmit: () => submit(), onPick: submit, placeholder: search.placeholder, ...(mail ? { suggestions } : {}) }}
      onLeave={() => setTyped(null)}
    />
  );
}
