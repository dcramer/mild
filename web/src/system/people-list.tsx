'use client';
import { Combobox } from '@base-ui/react/combobox';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { type Party, isWho, sameAddress } from '@/lib/addresses.ts';

/** Who a name or address being typed may be. */
export type Suggest = (typed: string, signal: AbortSignal) => Promise<Party[]>;

/** A pause in typing before suggestions are asked for, so a word typed quickly is one request. */
const PAUSE_MS = 120;

/**
 * Whom `suggest` finds for `text`, everywhere people are suggested. Until it answers (`waiting`), who was found for what
 * was typed before is narrowed to whom `text` may still be (`narrow`, made once), so nobody else is ever offered.
 */
export function usePeopleFound(
  text: string,
  suggest: Suggest,
  narrow: (who: Party, typed: string) => boolean = isWho,
): { people: Party[]; waiting: boolean; forget: () => void } {
  const [found, setFound] = useState<{ words: string; people: Party[] }>({ words: '', people: [] });
  const words = text.trim();
  useEffect(() => {
    if (words === '') return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      suggest(words, controller.signal).then(
        (people) => setFound({ words, people }),
        () => {
          if (!controller.signal.aborted) setFound({ words, people: [] });
        },
      );
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [words, suggest]);
  const waiting = words !== '' && found.words !== words;
  const people = words === '' ? [] : waiting ? found.people.filter((p) => narrow(p, words)) : found.people;
  return { people, waiting, forget: () => setFound({ words: '', people: [] }) };
}

/**
 * The keys of a box that people are offered under. The first is highlighted as it is typed, and Enter or Tab picks who
 * is; but what is `finished` as typed (a whole address) stays as it is unless the arrows moved to someone. `take` is
 * given each key first, and is true when it was a pick. `root` is for the box's `Combobox` or `Autocomplete`.
 */
export function usePick({ offered, finished, onPick }: { offered: readonly Party[]; finished: boolean; onPick: (who: Party) => void }) {
  const highlighted = useRef<{ who: Party; moved: boolean } | null>(null);
  return {
    root: {
      autoHighlight: !finished,
      onItemHighlighted: (who: Party | undefined, { reason }: { reason: string }) => {
        highlighted.current = who ? { who, moved: reason === 'keyboard' } : null;
      },
    },
    take: (event: KeyboardEvent<HTMLInputElement> & { preventBaseUIHandler: () => void }): boolean => {
      const pick = event.key === 'Enter' ? !(event.metaKey || event.ctrlKey) : event.key === 'Tab' && !event.shiftKey;
      if (!pick || event.nativeEvent.isComposing) return false;
      const now = highlighted.current;
      // The highlight may be of a list since closed, or narrowed.
      const who = now && (now.moved || !finished) ? offered.find((p) => sameAddress(p, now.who)) : undefined;
      event.preventBaseUIHandler();
      if (!who) return false;
      event.preventDefault();
      highlighted.current = null;
      onPick(who);
      return true;
    },
  };
}

/** Someone offered, in every list of people: their name over their address, or the address alone. */
export function Person({ who }: { who: Party }) {
  return (
    <span className="flex min-w-0 flex-1 flex-col">
      <span className="truncate">{who.name ?? who.address}</span>
      {who.name ? <span className="truncate text-sm text-muted-foreground">{who.address}</span> : null}
    </span>
  );
}

/** The people an address box offers, under it: in a `Combobox` (`Recipients`) or an `Autocomplete` (`AddressInput`), whose items these are. */
export function PeopleList() {
  return (
    <Combobox.Portal>
      <Combobox.Positioner sideOffset={4} align="start" className="z-50">
        <Combobox.Popup className="sheet max-h-(--available-height) w-[min(24rem,var(--available-width))] overflow-y-auto bg-popover p-1 text-sm outline-none">
          <Combobox.List>
            {(p: Party) => (
              <Combobox.Item
                key={p.address.toLowerCase()}
                value={p}
                className="flex cursor-pointer px-2 py-1.5 outline-none select-none data-highlighted:bg-(--fill-strong) pointer-coarse:min-h-11"
              >
                <Person who={p} />
              </Combobox.Item>
            )}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  );
}
