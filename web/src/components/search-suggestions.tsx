'use client';
import { useSyncExternalStore } from 'react';
import { usePeople } from '@/lib/api/reads.ts';
import { keepRead, readReads } from '@/lib/device.ts';
import { keptReads, readName } from '@/lib/kept.ts';
import { reveal } from '@/lib/reveal.ts';
import type { Suggestion } from '@/system';

/** How many searches this device keeps to offer again. */
const RECENT = 5;
const KEPT = readName(['recent-searches']);

const listeners = new Set<() => void>();
const NONE: readonly string[] = [];
const recent = () => (keptReads.get(KEPT)?.value as readonly string[] | undefined) ?? NONE;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  void readReads().then(listener);
  return () => listeners.delete(listener);
};

/** Keep `q` among the searches this device offers again, newest first: a search the reader went on to open something from. */
export function rememberSearch(q: string) {
  const search = q.trim();
  if (search === '') return;
  void keepRead(KEPT, [search, ...recent().filter((s) => s !== search)].slice(0, RECENT));
  for (const listener of listeners) listener();
}

/** Gmail's operators, offered as their start is typed. */
const OPERATORS = [
  'from:',
  'to:',
  'subject:',
  'has:attachment',
  'filename:',
  'is:unread',
  'is:read',
  'is:starred',
  'in:inbox',
  'in:sent',
  'in:spam',
  'in:trash',
  'in:anywhere',
  'label:',
  'after:',
  'before:',
  'newer_than:',
  'older_than:',
];
/** An operator whose value is an address, and the start of that value: `from:ad`. */
const ADDRESSED = /^(from|to|cc|bcc):([^\s"{}()]*)$/i;

/**
 * What Inbox's search offers for what is typed, as Gmail's does: with nothing typed, the searches this device made
 * before; for the word being typed, the operators it starts and the people whose name or address it starts, each
 * picked as `from:` (or the operator it follows) and their address.
 */
export function useSearchSuggestions(typed: string): Suggestion[] {
  const searches = useSyncExternalStore(subscribe, recent, () => NONE);
  // The word being typed: the box ends in it, with no space after.
  const word = /(?:^|\s)(-?)([^\s"{}()-][^\s"{}()]*)$/.exec(typed);
  const last = word?.[2] ?? '';
  const addressed = ADDRESSED.exec(last);
  const operator = addressed ? addressed[1].toLowerCase() : last.includes(':') ? null : 'from';
  const person = operator === null ? '' : (addressed?.[2] ?? last);
  const people = usePeople(person.length >= 2 ? person : '');
  if (typed.trim() === '') return searches.map((search) => ({ key: `search ${search}`, label: search, value: search }));
  if (!word) return [];
  const before = typed.slice(0, typed.length - last.length);
  const operators =
    last.length >= 2 && !last.includes(':')
      ? OPERATORS.filter((o) => o.startsWith(last.toLowerCase())).map((o) => ({
          key: `operator ${o}`,
          label: o,
          value: `${before}${o}${o.endsWith(':') ? '' : ' '}`,
        }))
      : [];
  const found =
    operator === null || person.length < 2 || people.previous
      ? []
      : (people.data?.addresses ?? []).map((a) => {
          const address = reveal(a.address);
          const name = a.name ? reveal(a.name) : null;
          return {
            key: `person ${address}`,
            label: name ?? address,
            ...(name ? { detail: address } : {}),
            value: `${before}${operator}:${address} `,
          };
        });
  return [...operators, ...found];
}
