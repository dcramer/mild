'use client';
import { useSyncExternalStore } from 'react';
import { type Party, isWho } from '@/lib/addresses.ts';
import { suggestInSearch } from '@/lib/api/people.ts';
import { keepRead, readReads } from '@/lib/device.ts';
import { keptReads, readName } from '@/lib/kept.ts';
import { type Suggestion, usePeopleFound } from '@/system';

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
/**
 * The name a search may end in: its last words, three at most, with no quote, group or operator among them but one for an
 * address before the first (`invoice john sm`, `from:ada lov`).
 */
const NAME = /(?:^|\s)-?(?:(from|to|cc|bcc):)?([^\s"{}():-][^\s"{}():]*(?:\s+[^\s"{}():-][^\s"{}():]*){0,2})$/i;

/** Where in `name` the words that `who` is found by start: the most of its last words that are all theirs; -1 for none. */
function nameAt(who: Party, name: string): number {
  for (const word of name.matchAll(/\S+/g)) if (isWho(who, name.slice(word.index))) return word.index;
  return -1;
}
const isAtEnd = (who: Party, name: string) => nameAt(who, name) !== -1;

/**
 * What Inbox's search offers for what is typed, as Gmail's does: with nothing typed, the searches this device made
 * before; for the word being typed, the operators it starts, and the people whom the last words typed name, each
 * picked as `from:` (or the operator before them) and their address in place of those words.
 */
export function useSearchSuggestions(typed: string): Suggestion[] {
  const searches = useSyncExternalStore(subscribe, recent, () => NONE);
  const named = NAME.exec(typed);
  // One letter starts too many names.
  const name = named && /\S{2}$/.test(named[2]) ? named[2] : '';
  const { people } = usePeopleFound(name, suggestInSearch, isAtEnd);
  if (typed.trim() === '') return searches.map((search) => ({ key: `search ${search}`, label: search, value: search }));
  // The word being typed: the box ends in it, with no space after.
  const last = /(?:^|[\s-])([^\s"{}()-][^\s"{}()]*)$/.exec(typed)?.[1] ?? '';
  const before = typed.slice(0, typed.length - last.length);
  const operators =
    last.length >= 2 && !last.includes(':')
      ? OPERATORS.filter((o) => o.startsWith(last.toLowerCase())).map((o) => ({
          key: `operator ${o}`,
          label: o,
          value: `${before}${o}${o.endsWith(':') ? '' : ' '}`,
        }))
      : [];
  const operator = named?.[1];
  const found = people.map((who) => {
    const at = nameAt(who, name);
    // An operator is only for the words right after it: `from:ada grace` with Grace picked keeps `from:ada`.
    const replaced = name.length - at + (at === 0 && operator ? operator.length + 1 : 0);
    return {
      key: `person ${who.address}`,
      label: who,
      value: `${typed.slice(0, typed.length - replaced)}${(at === 0 && operator?.toLowerCase()) || 'from'}:${who.address} `,
    };
  });
  return [...operators, ...found];
}
