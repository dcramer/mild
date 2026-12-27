import { useCallback } from 'react';
import type { AddressSuggestion } from '../../../../src/dashboard/types.ts';
import { type Party, isWho } from '../addresses.ts';
import { reveal } from '../reveal.ts';
import { api } from './endpoints.ts';
import { useManage } from './reads.ts';

const parties = ({ addresses }: { addresses: AddressSuggestion[] }): Party[] =>
  addresses.map((a) => ({ address: reveal(a.address), ...(a.name ? { name: reveal(a.name) } : {}) }));

/** Whom the person may write to, for an address being typed: their address book. */
export const suggestPeople = async (typed: string, signal: AbortSignal) => parties(await api.addresses(typed, signal));

/** Whom a search may be about, for a name or address typed last in it: those they may write to, then who only sends in bulk. */
export const suggestInSearch = async (typed: string, signal: AbortSignal) => parties(await api.addresses(typed, signal, 'anyone'));

/** Whom the person has mail from, lists and all, for an address being typed. */
export const suggestSenders = async (typed: string, signal: AbortSignal) => parties(await api.addresses(typed, signal, 'senders'));

/** Where mail to the person may be sent, for an address being typed: their own, aliases too, then whom they write to (a group). */
export function useSuggestSentTo() {
  const accounts = useManage({ mailbox: '' }).data?.accounts;
  return useCallback(
    async (typed: string, signal: AbortSignal): Promise<Party[]> => {
      const own = (accounts ?? [])
        .flatMap((a) => [a.email, ...a.aliases])
        .map((address): Party => ({ address }))
        .filter((who) => isWho(who, typed));
      return [...own, ...(await suggestPeople(typed, signal))];
    },
    [accounts],
  );
}
