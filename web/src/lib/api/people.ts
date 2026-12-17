import { useCallback } from 'react';
import type { AddressSuggestion } from '../../../../src/dashboard/types.ts';
import type { Party } from '../addresses.ts';
import { reveal } from '../reveal.ts';
import { api } from './endpoints.ts';
import { useManage } from './reads.ts';

const parties = ({ addresses }: { addresses: AddressSuggestion[] }): Party[] =>
  addresses.map((a) => ({ address: reveal(a.address), ...(a.name ? { name: reveal(a.name) } : {}) }));

/** Whom the person may write to, for an address being typed: their address book. */
export const suggestPeople = async (typed: string, signal: AbortSignal) => parties(await api.addresses(typed, signal));

/** Whom the person has mail from, lists and all, for an address being typed. */
export const suggestSenders = async (typed: string, signal: AbortSignal) => parties(await api.addresses(typed, signal, 'senders'));

const wordsIn = (text: string) =>
  text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter(Boolean);

/** Where mail to the person may be sent, for an address being typed: their own, aliases too, then whom they write to (a group). */
export function useSuggestSentTo() {
  const accounts = useManage({ mailbox: '' }).data?.accounts;
  return useCallback(
    async (typed: string, signal: AbortSignal): Promise<Party[]> => {
      const own = (accounts ?? [])
        .flatMap((a) => [a.email, ...a.aliases])
        .filter((address) => wordsIn(typed).every((t) => wordsIn(address).some((w) => w.startsWith(t))));
      return [...own.map((address) => ({ address })), ...(await suggestPeople(typed, signal))];
    },
    [accounts],
  );
}
