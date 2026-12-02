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
 * The search box, with what it suggests for what is typed under it: shown while it has the focus, moved through with
 * the arrows and picked with Enter, as the address bar's are; Escape puts the list away, then is the box's.
 */
export function SearchInput({
  suggestions = NO_SUGGESTIONS,
  value,
  onChange,
  onFocus,
  onKeyDown,
  under,
  ...input
}: {
  suggestions?: readonly Suggestion[];
  value: string;
  onChange: (value: string) => void;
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
      value={value}
      onValueChange={(next) => onChange(next)}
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
          setWanted(true);
          onFocus?.(event);
        }}
        onBlur={() => setWanted(false)}
        onKeyDown={(event) => {
          if (open && (event.key === 'Escape' || (event.key === 'Enter' && highlighted.current))) return;
          // With nothing to put away, Escape would empty the box.
          if (event.key === 'Escape') event.preventBaseUIHandler();
          onKeyDown?.(event);
        }}
      />
      <Autocomplete.Portal>
        <Autocomplete.Positioner anchor={under} sideOffset={6} align="start" className="z-50">
          <Autocomplete.Popup className="sheet max-h-(--available-height) w-[min(var(--anchor-width),var(--available-width))] overflow-y-auto bg-popover p-1 outline-none">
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
