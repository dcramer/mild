'use client';
import { Menu as Base } from '@base-ui/react/menu';
import { CheckIcon } from 'lucide-react';
import { type ReactNode, useRef } from 'react';

export interface MenuItem {
  label: string;
  onSelect: () => void;
  disabled?: boolean;
  /** Under the label: why it cannot be pressed, or what it will do. */
  note?: string;
  /** The one of a few ways to see something that is showing now, ticked. */
  on?: boolean;
  /** It draws a field that takes the cursor, which closing the menu would otherwise give back to the button. */
  enters?: boolean;
}

/** Items that belong together under a name of their own, set apart from the rest by a rule. */
export interface MenuGroup {
  group: string;
  items: readonly MenuItem[];
}

/** Who someone is, as the initial of their address. Never a picture: the page loads nothing from another origin. */
export function Avatar({ name }: { name: string }) {
  return (
    <span aria-hidden className="flex size-(--control) items-center justify-center rounded-(--corner) bg-(--fill) font-heading text-sm font-bold uppercase">
      {name.trim().charAt(0) || '?'}
    </span>
  );
}

/**
 * A few things to do, kept behind one button until wanted. `trigger` is what the button shows (an
 * `Avatar`, an icon) and `label` names it; `heading` says what the menu is about. Opens under the
 * button, lined up with its `align` edge, and stays inside the screen. Choosing one value from several is a `Select`, not a
 * menu, unless the choice sits among the menu's own (the mailbox, in the account menu): then it is a `MenuGroup` of `on` items.
 */
export function Menu({
  label,
  trigger,
  heading,
  items,
  align = 'start',
}: {
  label: string;
  trigger: ReactNode;
  heading?: ReactNode;
  items: readonly (MenuItem | MenuGroup)[];
  align?: 'start' | 'end';
}) {
  const entered = useRef(false);
  const choose = (item: MenuItem) => {
    entered.current = item.enters === true;
    item.onSelect();
  };
  return (
    <Base.Root onOpenChange={(open) => open && (entered.current = false)}>
      <Base.Trigger
        aria-label={label}
        className="press inline-flex shrink-0 cursor-pointer items-center justify-center hover:bg-(--fill) data-popup-open:bg-(--fill-strong)"
      >
        {trigger}
      </Base.Trigger>
      <Base.Portal>
        <Base.Positioner sideOffset={6} align={align} className="z-50">
          <Base.Popup
            finalFocus={() => !entered.current}
            className="sheet max-h-(--available-height) max-w-[calc(100vw-2rem)] min-w-52 overflow-y-auto bg-popover p-1 text-sm text-foreground outline-none"
          >
            {heading ? <div className="row mb-1 px-2 pt-1.5 pb-2.5">{heading}</div> : null}
            {items.map((item) =>
              'group' in item ? (
                <Base.Group key={item.group} className="row mb-1 pb-1">
                  <Base.GroupLabel className="slug px-2 pt-1.5 pb-1 text-muted-foreground">{item.group}</Base.GroupLabel>
                  {item.items.map((each) => (
                    <Item key={each.label} item={each} onChoose={choose} />
                  ))}
                </Base.Group>
              ) : (
                <Item key={item.label} item={item} onChoose={choose} />
              ),
            )}
          </Base.Popup>
        </Base.Positioner>
      </Base.Portal>
    </Base.Root>
  );
}

function Item({ item, onChoose }: { item: MenuItem; onChoose: (item: MenuItem) => void }) {
  return (
    <Base.Item
      disabled={item.disabled ?? false}
      onClick={() => onChoose(item)}
      {...(item.on === undefined ? {} : { role: 'menuitemradio', 'aria-checked': item.on })}
      className="flex cursor-pointer data-disabled:cursor-default flex-col justify-center px-2 py-1.5 outline-none select-none data-disabled:text-muted-foreground data-highlighted:bg-(--fill-strong) pointer-coarse:min-h-11"
    >
      <span className="flex items-center gap-3 font-medium">
        <span className="min-w-0 flex-1 break-all">{item.label}</span>
        {item.on ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
      </span>
      {item.note ? <span className="text-muted-foreground">{item.note}</span> : null}
    </Base.Item>
  );
}
