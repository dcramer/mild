import type { ReactNode } from 'react';
import { cn } from '@/lib/utils.ts';

/**
 * The page going dark under a search that opens over its list: as soon as the search is typed in, within the
 * `group/list` that holds it, and for as long as there is a sheet of what it found (`open`). Then a press on it
 * closes the search; until then a press lands on the list under it, unless it `blocks`, and the rail (`rail.tsx`) is above it throughout.
 */
export function SearchScrim({ open, blocks = false, onPress }: { open: boolean; blocks?: boolean; onPress: () => void }) {
  return (
    <div
      aria-hidden
      className={cn(
        'fixed inset-0 z-30 hidden bg-(--scrim) transition-opacity duration-(--motion-layer) md:block',
        !open && 'pointer-events-none opacity-0 group-has-[[type=search]:focus]/list:opacity-100',
        blocks && 'group-has-[[type=search]:focus]/list:pointer-events-auto',
      )}
      // Before the press takes the focus from the search, and with it what is dimmed.
      {...(blocks ? { onMouseDown: (event) => (event.preventDefault(), onPress()) } : { onClick: onPress })}
    />
  );
}

/** What a search found, on a sheet over the list it was searched from; on a phone, the whole screen under the search. The page scrolls it. */
export function SearchSheet({ children }: { children: ReactNode }) {
  return (
    <section
      aria-label="Search results"
      className="sheet-wide bg-popover [--background:var(--popover)] [--surface:var(--popover)] phone:-mx-4 phone:min-h-svh phone:px-4 phone:pt-3 md:relative md:z-40 md:px-5 md:pt-3 md:pb-4"
    >
      {children}
    </section>
  );
}
