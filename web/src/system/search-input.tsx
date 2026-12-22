'use client';
import { Autocomplete } from '@base-ui/react/autocomplete';
import { type ComponentProps, type ReactNode, type RefObject, useRef, useState } from 'react';

/** Something to search for, offered under the search as the reader types: a sender, a search made before. */
export interface Suggestion {
  key: string;
  label: ReactNode;
  /** Quieter, after it: an address after a name. */
  detail?: ReactNode;
  /** What the box holds once it is picked. */
  value: string;
}

const NO_SUGGESTIONS: readonly Suggestion[] = [];

/**
 * Show recent searches on empty focus. With a query already in the box, only typing or the arrows open suggestions.
 */
export function SearchInput({
  suggestions = NO_SUGGESTIONS,
  value,
  onChange,
  onPick,
  onFocus,
  onKeyDown,
  under,
  ...input
}: {
  suggestions?: readonly Suggestion[];
  value: string;
  onChange: (value: string) => void;
  /** A suggestion was picked that is a whole search, not the start of one (`from:`). */
  onPick?: ((value: string) => void) | undefined;
  /** What the list hangs under, as wide: the box with its icon and presses. */
  under: RefObject<HTMLElement | null>;
} & Omit<ComponentProps<'input'>, 'value' | 'onChange'>) {
  const [wanted, setWanted] = useState(false);
  const highlighted = useRef<Suggestion | undefined>(undefined);
  const open = wanted && suggestions.length > 0;
  // A box that suggests nothing is only a search box.
  if (suggestions === NO_SUGGESTIONS)
    return <input type="search" {...input} value={value} onChange={(event) => onChange(event.target.value)} onFocus={onFocus} onKeyDown={onKeyDown} />;
  return (
    <Autocomplete.Root
      items={suggestions}
      mode="none"
      openOnInputClick={false}
      value={value}
      onValueChange={(next, { reason }) => {
        if (reason === 'input-change') setWanted(true);
        onChange(next);
        if (reason === 'item-press' && !next.endsWith(':')) onPick?.(next);
      }}
      open={open}
      // Emptied, the box offers what was searched before.
      onOpenChange={(next, { reason }) => setWanted(next || reason === 'input-change' || reason === 'input-clear')}
      itemToStringValue={(suggestion: Suggestion) => suggestion.value}
      onItemHighlighted={(suggestion) => {
        highlighted.current = suggestion;
      }}
    >
      <Autocomplete.Input
        type="search"
        {...input}
        onFocus={(event) => {
          setWanted(value === '');
          onFocus?.(event);
        }}
        onBlur={() => setWanted(false)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (open && (event.key === 'Escape' || (event.key === 'Enter' && highlighted.current))) return;
          if (event.key === 'Escape' || event.key === 'Enter') {
            event.preventBaseUIHandler();
            setWanted(false);
          }
          onKeyDown?.(event);
        }}
      />
      <Autocomplete.Portal>
        <Autocomplete.Positioner anchor={under} sideOffset={5} align="start" alignOffset={-1} className="z-50">
          <Autocomplete.Popup className="sheet max-h-[min(16rem,var(--available-height))] w-[min(32rem,var(--anchor-width),var(--available-width))] overflow-y-auto overscroll-contain bg-popover p-1 outline-none">
            <Autocomplete.List aria-label="Suggestions">
              {(suggestion: Suggestion) => (
                <Autocomplete.Item
                  key={suggestion.key}
                  value={suggestion}
                  className="flex min-w-0 cursor-pointer items-baseline gap-2 px-2 py-1.5 outline-none select-none data-highlighted:bg-(--fill-strong) pointer-coarse:min-h-11 pointer-coarse:items-center"
                >
                  <span className="min-w-0 shrink truncate">{suggestion.label}</span>
                  {suggestion.detail ? <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground">{suggestion.detail}</span> : null}
                </Autocomplete.Item>
              )}
            </Autocomplete.List>
          </Autocomplete.Popup>
        </Autocomplete.Positioner>
      </Autocomplete.Portal>
    </Autocomplete.Root>
  );
}
