'use client';
import { SearchIcon, XIcon } from 'lucide-react';
import { type ReactNode, type RefObject, useRef } from 'react';
import { cn } from '@/lib/utils.ts';
import { Button } from './button.tsx';
import { useShortcut } from './keys.tsx';
import { Narrowed } from './mailbox.tsx';
import { SearchInput, type Suggestion } from './search-input.tsx';
import { SearchScrim } from './search-sheet.tsx';
import { Tooltip } from './tooltip.tsx';

export interface FieldSearch {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onSubmit?: () => void;
  onPick?: (value: string) => void;
  ask?: { onAsk: () => void; busy: boolean };
  suggestions?: readonly Suggestion[];
}

/** The outline a desktop's search shares with what ends its bar. */
export const SEARCH_BAR =
  'flex min-w-0 flex-1 items-stretch rounded-(--corner) border border-(--frame) transition-colors duration-(--motion-color) has-[[type=search]:focus]:border-foreground has-[[type=search]:focus]:ring-1 has-[[type=search]:focus]:ring-foreground';

/**
 * The strip a desktop's search is pinned to the top of the screen on: it covers what scrolls under it, as dark as the
 * page while that is dimmed. Its padding is taken back by its margins, so it rests where it would without them.
 */
export const SEARCH_STRIP =
  'md:sticky md:top-0 md:z-20 md:-mx-(--page-bleed) md:-mt-[calc(0.75rem+var(--safe-top))] md:bg-background md:px-(--page-bleed) md:pt-[calc(0.75rem+var(--safe-top))] md:transition-colors md:duration-(--motion-layer)';
/** Over a dimmed page a press beside the search is on the page: it closes the search as one anywhere else on the page does. */
export const SEARCH_STRIP_LIT = 'md:z-40 md:bg-(--background-dimmed) md:pointer-events-none md:*:pointer-events-auto';
export const SEARCH_STRIP_TYPING = 'md:group-has-[[type=search]:focus]/list:z-40 md:group-has-[[type=search]:focus]/list:bg-(--background-dimmed)';

/** A search's own line: `lead` in place of its icon (Back), the box, a press to clear it, and `hint`, its key, while it is empty. */
export function SearchField({
  search,
  input,
  mobile = false,
  lead,
  hint,
  end,
  onFocus,
  onChange,
  onEscape,
}: {
  search: FieldSearch;
  input: RefObject<HTMLInputElement | null>;
  mobile?: boolean;
  lead?: ReactNode;
  hint?: ReactNode;
  end?: ReactNode;
  onFocus?: () => void;
  onChange: (value: string) => void;
  onEscape: () => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  return (
    <div ref={box} className={cn('flex min-w-0 flex-1 items-center', mobile ? 'h-full' : 'h-9 pr-2')}>
      {lead ?? (mobile ? null : <SearchIcon aria-hidden className="mx-2.5 size-4 shrink-0 text-muted-foreground" />)}
      <SearchInput
        under={box}
        ref={input}
        {...(search.suggestions ? { suggestions: search.suggestions } : {})}
        onPick={search.onPick}
        onFocus={onFocus}
        className="focus-within-shown min-w-0 flex-1 bg-transparent text-base placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
        aria-label={search.placeholder}
        aria-keyshortcuts="/"
        placeholder={search.placeholder}
        enterKeyHint="search"
        value={search.value}
        onChange={onChange}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
          event.preventDefault();
          event.currentTarget.blur();
          if (event.key === 'Enter') search.onSubmit?.();
          else onEscape();
        }}
      />
      {search.value.trim() ? (
        <>
          <Button
            variant="quiet"
            size="icon"
            aria-label="Clear search"
            className={mobile ? 'size-11' : 'size-9'}
            onClick={() => {
              search.onChange('');
              // Focus after the empty field has drawn so it offers recent searches.
              queueMicrotask(() => input.current?.focus());
            }}
          >
            <XIcon aria-hidden />
          </Button>
          {search.ask ? (
            <Tooltip says="Turn a description into search filters" className="flex shrink-0">
              <Button variant="quiet" className={mobile ? 'h-11 min-w-11 px-2 gap-0' : 'h-9 px-2 gap-0'} busy={search.ask.busy} onClick={search.ask.onAsk}>
                <span>
                  AI<span className="max-[23rem]:sr-only"> search</span>
                </span>
              </Button>
            </Tooltip>
          ) : null}
        </>
      ) : (
        hint
      )}
      {end}
    </div>
  );
}

/**
 * A list's search over what was opened from it, where the list has it, so opening a message moves nothing at the top of
 * the screen: pinned there with the reader's bar under it, the page dimmed while it is typed in. It looks nothing up until
 * Enter, which leaves for what it found; left any other way (Escape, a press on what is dimmed) it says again what it
 * said, and the message has the focus back, for the keys that scroll it. Not on a phone, whose reader starts with its bar.
 */
export function ReaderSearch({ search, onLeave }: { search: FieldSearch; onLeave: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  const from = useRef<Element | null>(null);
  const back = () => {
    input.current?.blur();
    if (from.current instanceof HTMLElement) from.current.focus({ preventScroll: true });
  };
  const slash = useShortcut('/', 'Search', () => input.current?.focus());
  return (
    // Not a box of its own, which would be all the strip could stick within.
    <div data-reader-search className="group/list contents phone:hidden">
      <SearchScrim open={false} blocks onPress={back} />
      <div
        role="search"
        className={cn(SEARCH_STRIP, SEARCH_STRIP_TYPING, 'md:mb-1 md:group-has-[[type=search]:focus]/list:pointer-events-none md:*:pointer-events-auto')}
        onFocus={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) from.current = event.relatedTarget;
        }}
        onBlur={(event) => {
          // Still the focus of the page: it is the window that was left.
          if (document.activeElement !== event.target && !event.currentTarget.contains(event.relatedTarget)) onLeave();
        }}
      >
        <div className="flex items-center gap-3">
          <div className={cn(SEARCH_BAR, 'bg-(--field)')}>
            <SearchField search={search} input={input} hint={slash} onChange={search.onChange} onEscape={back} />
          </div>
          <Narrowed />
        </div>
      </div>
    </div>
  );
}
