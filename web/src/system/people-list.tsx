'use client';
import { Combobox } from '@base-ui/react/combobox';
import { useEffect, useState } from 'react';
import type { Party } from '@/lib/addresses.ts';

/** Who an address being typed may be. */
export type Suggest = (typed: string, signal: AbortSignal) => Promise<Party[]>;

/** A pause in typing before suggestions are asked for, so a word typed quickly is one request. */
const PAUSE_MS = 120;

/** Whom `suggest` finds for `text`, and what forgets them. What was found for an earlier word stays until the next is. */
export function useFound(text: string, suggest: Suggest): [Party[], () => void] {
  const [found, setFound] = useState<Party[]>([]);
  useEffect(() => {
    const words = text.trim();
    if (words === '') return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      suggest(words, controller.signal).then(
        (parties) => setFound(parties),
        () => {},
      );
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [text, suggest]);
  return [found, () => setFound([])];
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
                className="flex cursor-pointer flex-col px-2 py-1.5 outline-none select-none data-highlighted:bg-(--fill-strong) pointer-coarse:min-h-11"
              >
                <span className="truncate">{p.name ?? p.address}</span>
                {p.name ? <span className="truncate text-muted-foreground">{p.address}</span> : null}
              </Combobox.Item>
            )}
          </Combobox.List>
        </Combobox.Popup>
      </Combobox.Positioner>
    </Combobox.Portal>
  );
}
