'use client';
import { Popover as Base } from '@base-ui/react/popover';
import type { Party } from '@/lib/addresses.ts';

/**
 * Whom a name being typed in `DraftText` may be, floating at `anchor` (where its sign is) as `Recipients`' list floats
 * under its line. The focus stays in the text, which points at the `highlighted` option and moves it by the keys; the
 * pointer highlights and picks too. Escape or a press elsewhere is `onClose`.
 */
export function MentionList({
  list,
  parties,
  highlighted,
  onHighlight,
  onPick,
  onClose,
  anchor,
}: {
  /** The listbox's id, which the text names; each option's is it and its place. */
  list: string;
  parties: readonly Party[];
  highlighted: number;
  onHighlight: (index: number) => void;
  onPick: (who: Party) => void;
  onClose: () => void;
  anchor: () => DOMRect;
}) {
  return (
    <Base.Root
      open={parties.length > 0}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <Base.Portal>
        <Base.Positioner anchor={{ getBoundingClientRect: anchor }} side="bottom" align="start" sideOffset={4} collisionPadding={16} className="z-50">
          <Base.Popup
            initialFocus={false}
            finalFocus={false}
            className="sheet max-h-(--available-height) w-[min(24rem,var(--available-width))] overflow-y-auto bg-popover p-1 text-sm outline-none"
          >
            <div id={list} role="listbox" aria-label="People to name">
              {parties.map((p, i) => (
                <div
                  key={p.address.toLowerCase()}
                  id={`${list}-${i}`}
                  role="option"
                  aria-selected={i === highlighted}
                  tabIndex={-1}
                  data-highlighted={i === highlighted ? '' : undefined}
                  className="flex cursor-pointer flex-col px-2 py-1.5 outline-none select-none data-highlighted:bg-(--fill-strong) pointer-coarse:min-h-11"
                  // Picked as it is pressed, so the text keeps the focus and the cursor its place. A tap sends this too.
                  onMouseDown={(event) => {
                    event.preventDefault();
                    onPick(p);
                  }}
                  onMouseEnter={() => onHighlight(i)}
                >
                  <span className="truncate">{p.name ?? p.address}</span>
                  {p.name ? <span className="truncate text-muted-foreground">{p.address}</span> : null}
                </div>
              ))}
            </div>
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}
