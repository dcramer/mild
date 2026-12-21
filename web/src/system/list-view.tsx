'use client';
import { ArrowLeftIcon, CheckIcon, EllipsisIcon, SearchIcon, SlidersHorizontalIcon, XIcon } from 'lucide-react';
import { type ReactNode, createContext, useContext, useLayoutEffect, useEffectEvent, useState, useRef } from 'react';
import { createPortal } from 'react-dom';
import { count, plural } from '@/lib/format.ts';
import { afterPaint, cn } from '@/lib/utils.ts';
import { beginSearch, goBack, useSearchEntry } from '@/lib/params.ts';
import { reach } from '@/lib/place.ts';
import { scroller } from '@/lib/scroller.ts';
import { usePhone } from './phone.ts';
import { Tooltip } from './tooltip.tsx';
import { Button } from './button.tsx';
import { useShortcut } from './keys.tsx';
import { Menu } from './menu.tsx';
import { Mailbox } from '@/lib/narrowed.ts';
import { Narrowed } from './mailbox.tsx';
import { BarSlot, ToBar } from './nav.tsx';
import { Failure } from './note.tsx';
import { SearchScrim, SearchSheet } from './search-sheet.tsx';
import { SearchInput, type Suggestion } from './search-input.tsx';
import { type Thumb, ThumbBar } from './thumbs.tsx';

/** Where a list's views go on a phone; and the page's own action, which a desktop draws beside the list's search. */
const Views = createContext<{ at: HTMLElement | null; actions?: ReactNode }>({ at: null });

/** Draws the list's views in its head on a phone. */
function ToViews({ children }: { children: ReactNode }) {
  const { at } = useContext(Views);
  return at ? createPortal(children, at) : null;
}

/**
 * A `ListPage`'s head: its name, the mailbox it is narrowed to, and the page's own action on the right. On a phone it
 * is one line under the top bar, holding the list's views as tabs, the mailbox and the action, and nothing while there
 * are none: the `TabBar` names the page. A desktop draws none of it: the rail already names the page, so the name is for
 * screen readers, and the mailbox and the action go beside the list's search (`ListView`).
 */
export function ListHead({ title, actions, children }: { title: string; actions?: ReactNode; children: ReactNode }) {
  const [at, setAt] = useState<HTMLElement | null>(null);
  return (
    <section className="flex flex-col gap-6 phone:gap-0">
      <header className="flex flex-wrap items-center gap-x-6 gap-y-3 phone:flex-nowrap phone:gap-x-2 md:sr-only phone:[html:has([data-searching])_&]:hidden">
        <div className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-x-3 gap-y-1">
          <span ref={setAt} className="peer flex min-w-0 empty:hidden md:hidden" />
          {/* The tab bar names the page on a phone. */}
          <h1 className="statement list-title min-w-0 wrap-anywhere phone:sr-only">{title}</h1>
          <span className="md:hidden">
            <Narrowed />
          </span>
        </div>
        {actions ? <div className="flex flex-wrap items-center gap-2 md:hidden">{actions}</div> : null}
      </header>
      <Views value={{ at, actions }}>{children}</Views>
    </section>
  );
}

interface SelectedAction {
  label: string;
  key: string;
  onPress: () => void;
  /** Seldom wanted: in the menu at the end of the bar, not on it. */
  tucked?: boolean;
}

/** Every row listed, or none once they all are; some of them shows as neither. */
function SelectAll({ count, total, select, clear }: { count: number; total: number; select: () => void; clear: () => void }) {
  const every = count >= total;
  return (
    <label className="-ml-3 flex h-full cursor-pointer items-center px-2.5">
      <input
        type="checkbox"
        aria-label="Select all"
        className="size-3.5 cursor-pointer accent-foreground"
        checked={every}
        ref={(box) => {
          if (box) box.indeterminate = !every;
        }}
        onChange={() => (every ? clear() : select())}
      />
    </label>
  );
}

/** The presses seldom wanted, behind one button; each keeps its key. */
function Tucked({ actions }: { actions: readonly SelectedAction[] }) {
  if (actions.length === 0) return null;
  return (
    <>
      {actions.map((action) => (
        <TuckedKey key={action.label} action={action} />
      ))}
      <Menu
        label="More"
        trigger={
          <span className="flex size-(--control) items-center justify-center">
            <EllipsisIcon aria-hidden className="size-4" />
          </span>
        }
        items={actions.map((action) => ({ label: action.label, onSelect: action.onPress }))}
      />
    </>
  );
}

function TuckedKey({ action }: { action: SelectedAction }) {
  void useShortcut(action.key, action.label, action.onPress);
  return null;
}

interface ActiveFilter {
  /** What is being narrowed and to what: "Label: Newsletters". */
  label: string;
  clear: () => void;
}

interface ListSearch {
  value: string;
  onChange: (value: string) => void;
  placeholder: string;
  onSubmit?: () => void;
  onExit?: () => void;
  ask?: { onAsk: () => void; busy: boolean };
  suggestions?: readonly Suggestion[];
}

/** What a search that looks further than the list has found. */
interface ListFound {
  /** Where it looked, as "9 results in all mail" ends. */
  place: string;
  waiting: boolean;
  total: number;
  more: boolean;
  /** Why it could not look, in the error's words. */
  error?: string | null;
  rows: ReactNode;
}

function resultsSaid({ place, waiting, total, more, error }: ListFound): string {
  if (error) return `Could not search ${place}`;
  if (waiting) return `Searching ${place}…`;
  if (total === 0) return `No results in ${place}`;
  return `${more ? `${count(total)}+ results` : plural(total, 'result')} in ${place}`;
}

/**
 * The standard way to show many of one thing, inside a `ListPage`: one outlined bar holding the search and the filter
 * button, at the top of the page as on a phone, then `intro` (anything the page shows before its list), then the rows. With `search.ask`, words in the
 * search can be put to the model, which answers with filters that then show as any others do. While rows are selected
 * (`RowCheck`), the bar holds what to do with them in place of the search (`selected`): a check that selects every row
 * listed (`all`) or none, how many, the presses, and a way to select none, so the rows do not move. A press seldom wanted
 * (`tucked`) waits in a menu at the end of the others, its key still working.
 *
 * The filter button opens a panel on the right that pushes the list left; closing it puts the list
 * back. While closed, the button shows how many filters are on and each is listed under the search
 * box with a way to clear it, so a narrowed list never looks like the whole of it.
 *
 * A desktop names the page only in its rail: the page's own action, and the mailbox it is narrowed to, end the bar,
 * or sit on a line of their own at the top where the list has none.
 *
 * A search either narrows the list in place, or looks further than it and has `found`, `null` until something is
 * searched. Then it opens over the list: on a desktop the page dims as soon as the search is typed in, and what it found
 * is a sheet under the bar, so results are never taken for the list, which is still there, out of reach, until the
 * search is closed (Esc, the button, or a press on what is dimmed). On a phone they are a screen of their own.
 *
 * On a phone the search is the top bar (`ToBar`) and the views are tabs under it (`ListHead`). Pressing the search
 * makes it a screen of its own, with Back in place of the menu. Back, or the browser’s, restores the list as it was.
 */
export function ListView({
  intro,
  search,
  found,
  view,
  filters,
  selected,
  children,
}: {
  /** What the page shows between its bar and its list. */
  intro?: ReactNode;
  search?: ListSearch;
  found?: ListFound | null;
  /** Which of a few ways to see the list, as segments at the end of the search bar: "Changed" or "Everything". */
  view?: { label: string; value: string; options: readonly (readonly [string, string])[]; onChange: (value: string) => void };
  filters?: { panel: ReactNode; active: ActiveFilter[] };
  /** Rows selected, and what can be done to all of them, each with its key; on a phone, `thumbs` along the bottom. `all`: how many rows are listed, and selecting them. */
  selected?: {
    count: number;
    clear: () => void;
    all?: { total: number; select: () => void };
    actions: readonly SelectedAction[];
    thumbs?: readonly Thumb[];
  };
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const desktopInput = useRef<HTMLInputElement>(null);
  const phoneInput = useRef<HTMLInputElement>(null);
  const barBox = useRef<HTMLDivElement>(null);
  const topBox = useRef<HTMLDivElement>(null);
  const on = filters?.active.length ?? 0;
  const bar = useContext(BarSlot);
  const { actions } = useContext(Views);
  const phone = usePhone() && bar !== undefined;
  const entry = useSearchEntry();
  const over = found !== undefined;
  const searching = phone && search !== undefined && (entry || !!found);
  const hasText = !!search?.value.trim();
  const active = search !== undefined && (entry || hasText || !!found);
  const choosing = !!selected?.count;
  const exit = () => {
    setOpen(false);
    if (entry) goBack();
    else if (search?.onExit) search.onExit();
    else search?.onChange('');
  };
  const slash = useShortcut('/', 'Search', () => (phone ? phoneInput : desktopInput).current?.focus(), { enabled: !!search && !choosing });
  const escape = useShortcut('Escape', choosing ? 'Select none' : 'Close search', selected?.count ? selected.clear : exit, { enabled: active });
  // The inbox may reuse the focused field and the very row that was selected in the results.
  const leave = useEffectEvent(() => {
    setOpen(false);
    desktopInput.current?.blur();
    phoneInput.current?.blur();
    selected?.clear();
  });
  const wasSearching = useRef(entry);
  useLayoutEffect(() => {
    if (wasSearching.current && !entry) leave();
    wasSearching.current = entry;
  }, [entry]);
  // On a phone the search is a screen of its own, from its top; leaving it, the list is where it was. Where that is is
  // taken as the search is pressed: opening it hides what is above the list, and the browser moves up to make up for it.
  const listAt = useRef(0);
  useLayoutEffect(() => {
    if (!searching) return;
    const y = listAt.current;
    scroller().scrollTo(0, 0);
    return () => {
      afterPaint(() => reach(y));
    };
  }, [searching]);
  const panel = open && (!phone || searching);
  const field = (mobile: boolean) => {
    if (!search) return null;
    const input = mobile ? phoneInput : desktopInput;
    // A search over the list closes from the sheet it opened.
    const hasBack = mobile ? searching : active && !over;
    return (
      <div ref={mobile ? topBox : barBox} className={cn('flex min-w-0 flex-1 items-center', mobile ? 'h-full' : 'h-9 pr-2')}>
        {hasBack ? (
          <Tooltip says={<>Close search {escape}</>} className="flex shrink-0">
            <Button
              variant="quiet"
              size="icon"
              aria-label={mobile ? 'Back' : 'Close search'}
              className={mobile ? 'size-11 text-base' : 'size-9'}
              onClick={exit}
            >
              <ArrowLeftIcon aria-hidden />
            </Button>
          </Tooltip>
        ) : mobile ? null : (
          <SearchIcon aria-hidden className="mx-2.5 size-4 shrink-0 text-muted-foreground" />
        )}
        <SearchInput
          under={mobile ? topBox : barBox}
          ref={input}
          {...(search.suggestions ? { suggestions: search.suggestions } : {})}
          onFocus={() => {
            if (!mobile || searching) return;
            listAt.current = scroller().scrollTop;
            beginSearch();
          }}
          className="focus-within-shown min-w-0 flex-1 bg-transparent text-base placeholder:text-muted-foreground [&::-webkit-search-cancel-button]:hidden"
          aria-label={search.placeholder}
          aria-keyshortcuts="/"
          placeholder={search.placeholder}
          enterKeyHint="search"
          value={search.value}
          onChange={(value) => {
            if (mobile) setOpen(false);
            search.onChange(value);
          }}
          onKeyDown={(event) => {
            if (event.nativeEvent.isComposing || (event.key !== 'Enter' && event.key !== 'Escape')) return;
            event.preventDefault();
            event.currentTarget.blur();
            if (event.key === 'Enter') search.onSubmit?.();
            else if (active) exit();
          }}
        />
        {hasText ? (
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
        ) : mobile ? null : (
          slash
        )}
        {mobile && searching && filters ? (
          <Button variant="quiet" size="icon" className="size-11" aria-label="Filters" aria-expanded={panel} onClick={() => setOpen(!panel)}>
            <SlidersHorizontalIcon aria-hidden />
          </Button>
        ) : null}
      </div>
    );
  };
  /** Rows, with what goes beside and under whichever the reader is on (`here`): the filters once opened, the thumbs' presses. */
  const laidOut = (rows: ReactNode, here: boolean) => (
    <div className={cn('grid grid-cols-[minmax(0,1fr)] gap-4', open && here && 'md:grid-cols-[minmax(0,1fr)_15rem]')}>
      <div className="flex min-w-0 flex-col gap-3 md:order-1">
        {rows}
        {/* After the rows, so the room it keeps at the end of the page does not push them down as it comes. */}
        {here && selected && selected.count > 0 && selected.thumbs ? <ThumbBar thumbs={selected.thumbs} /> : null}
      </div>
      {here && panel && filters ? (
        <aside aria-label="Filters" className="order-first flex flex-col gap-5 md:order-2 md:border-l md:border-dashed md:border-(--rule) md:pl-4">
          <div className="flex items-center justify-between">
            <p className="slug text-muted-foreground">Filters</p>
            {on > 0 ? (
              <Button variant="quiet" className="-my-1 -mr-2" onClick={() => filters.active.forEach((filter) => filter.clear())}>
                Clear all
              </Button>
            ) : null}
          </div>
          {filters.panel}
        </aside>
      ) : null}
    </div>
  );
  const mailbox = useContext(Mailbox);
  // A desktop's only head: the mailbox and the page's action, at the top of the page, beside the search, or on a line of
  // their own over a list with none.
  const aside =
    actions || mailbox ? (
      <div className="hidden shrink-0 items-center justify-end gap-2 md:flex">
        <Narrowed />
        {actions}
      </div>
    ) : null;
  return (
    <>
      {view ? (
        <ToViews>
          <div role="radiogroup" aria-label={view.label} className="-ml-2.5 flex h-11 items-stretch overflow-x-auto">
            {view.options.map(([key, text]) => (
              <button
                key={key}
                type="button"
                role="radio"
                aria-checked={key === view.value}
                className="relative shrink-0 cursor-pointer px-2.5 text-sm font-semibold text-muted-foreground after:absolute after:inset-x-2.5 after:bottom-1.5 after:h-0.5 aria-checked:text-foreground aria-checked:after:bg-foreground"
                onClick={() => view.onChange(key)}
              >
                {text}
              </button>
            ))}
          </div>
        </ToViews>
      ) : null}
      {/* On a phone the search is the top bar; while rows are selected, how many, and what to do with them along the bottom. */}
      {searching ? <span data-searching hidden /> : null}
      {selected && selected.count > 0 ? (
        <>
          <ToBar>
            <span className="flex h-full min-w-0 flex-1 items-center text-base font-semibold tabular-nums">{selected.count} selected</span>
            {selected.all && selected.count < selected.all.total ? (
              <Button variant="quiet" onClick={selected.all.select}>
                Select all
              </Button>
            ) : null}
            <button
              type="button"
              aria-label="Select none"
              className="press flex size-11 shrink-0 cursor-pointer items-center justify-center"
              onClick={selected.clear}
            >
              <XIcon aria-hidden className="size-5" />
            </button>
          </ToBar>
        </>
      ) : search ? (
        <ToBar>{field(true)}</ToBar>
      ) : null}

      <div className="group/list flex flex-col gap-3">
        {over ? <SearchScrim open={!!found} onPress={exit} /> : null}
        {search || filters || view ? (
          // On a phone the search is the top bar: nothing is left here but the filters that are on.
          <div
            className={cn(
              'flex flex-col gap-2',
              over && (found ? 'md:relative md:z-40' : 'md:group-has-[[type=search]:focus]/list:relative md:group-has-[[type=search]:focus]/list:z-40'),
              search && bar !== undefined && !(on > 0 && !panel) && 'phone:hidden',
            )}
          >
            <div className="flex items-center gap-3">
              {/* One bar: the search and the filters share an outline. On a phone they are the top bar. */}
              <div
                className={cn(
                  'flex min-w-0 flex-1 flex-wrap items-stretch rounded-(--corner) border border-(--frame) transition-colors duration-(--motion-color) has-[[type=search]:focus]:border-foreground has-[[type=search]:focus]:ring-1 has-[[type=search]:focus]:ring-foreground md:flex-nowrap',
                  search && 'bg-(--field)',
                  search && bar !== undefined && 'phone:hidden',
                )}
              >
                {selected && selected.count > 0 ? (
                  <div role="toolbar" aria-label="Selected rows" className="flex h-9 min-w-0 flex-1 items-center gap-1 pr-1 pl-3">
                    {selected.all ? <SelectAll count={selected.count} total={selected.all.total} select={selected.all.select} clear={selected.clear} /> : null}
                    <span className="mr-2 text-sm font-semibold tabular-nums">{selected.count} selected</span>
                    {selected.actions
                      .filter((action) => !action.tucked)
                      .map((action) => (
                        <Button key={action.label} variant="quiet" shortcut={action.key} onClick={action.onPress}>
                          {action.label}
                        </Button>
                      ))}
                    <Tucked actions={selected.actions.filter((action) => action.tucked)} />
                    <Button variant="quiet" size="icon" className="ml-auto" aria-label="Select none" onClick={selected.clear}>
                      <XIcon aria-hidden />
                    </Button>
                  </div>
                ) : search ? (
                  field(false)
                ) : (
                  <span className="h-9 flex-1" />
                )}
                {view ? (
                  <div role="radiogroup" aria-label={view.label} className="hidden h-9 shrink-0 border-l border-(--frame) md:flex">
                    {view.options.map(([key, text]) => (
                      <button
                        key={key}
                        type="button"
                        role="radio"
                        aria-checked={key === view.value}
                        className="flex-1 cursor-pointer px-3 text-sm font-medium text-muted-foreground hover:bg-(--fill) hover:text-foreground aria-checked:bg-(--fill-strong) aria-checked:text-foreground md:flex-none"
                        onClick={() => view.onChange(key)}
                      >
                        {text}
                      </button>
                    ))}
                  </div>
                ) : null}
                {filters ? (
                  <button
                    type="button"
                    aria-label={on > 0 ? `Filters, ${on} on` : 'Filters'}
                    aria-expanded={open}
                    className={cn(
                      'flex h-9 shrink-0 cursor-pointer items-center gap-2 border-l border-(--frame) px-3 text-sm font-semibold',
                      open ? 'bg-(--fill-strong)' : 'text-muted-foreground hover:bg-(--fill) hover:text-foreground',
                    )}
                    onClick={() => setOpen(!open)}
                  >
                    <SlidersHorizontalIcon aria-hidden className="size-4" />
                    Filters
                    {on > 0 ? <span className="hl mx-0 px-1.5 py-0 text-sm tabular-nums">{on}</span> : null}
                  </button>
                ) : null}
              </div>
              {aside}
            </div>
            {on > 0 && !panel ? (
              <ul className="flex min-w-0 flex-wrap items-center gap-1.5" aria-label="Filters that are on">
                {filters?.active.map((filter) => (
                  <li key={filter.label} className="min-w-0">
                    <button
                      type="button"
                      aria-label={`Clear ${filter.label}`}
                      className="press flex h-6 max-w-full cursor-pointer items-center gap-1 bg-(--fill) pr-1.5 pl-2 text-sm font-medium hover:bg-(--fill-strong)"
                      onClick={filter.clear}
                    >
                      <span className="truncate">{filter.label}</span>
                      <XIcon aria-hidden className="size-3 shrink-0 text-muted-foreground" />
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          aside
        )}
        {searching ? null : intro}

        {/* As tall as the screen, so the list shows around a short sheet; the list is cut to it, so a long one adds no page under the results. */}
        <div className={cn(found && 'md:relative md:min-h-[calc(100svh-4.5rem)]')}>
          {found ? (
            <SearchSheet>
              {laidOut(
                <>
                  <div className="flex min-h-(--control) items-center justify-between gap-3">
                    <h2 role="status" className="name tabular-nums">
                      {resultsSaid(found)}
                    </h2>
                    <Button className="phone:hidden" onClick={exit}>
                      Close search {escape}
                    </Button>
                  </div>
                  <Failure>{found.error}</Failure>
                  {found.rows}
                </>,
                true,
              )}
            </SearchSheet>
          ) : null}
          <div
            inert={!!found}
            aria-hidden={!!found || undefined}
            className={cn(found && 'phone:hidden md:absolute md:inset-x-0 md:top-0 md:h-full md:overflow-y-clip')}
          >
            {laidOut(children, !found)}
          </div>
        </div>
      </div>
    </>
  );
}

/**
 * Under a list too long for one page (Activity, Contacts): which of its rows these are and how many in all, and the
 * presses to the page before and after, newest first. Nothing while the list fits on one.
 */
export function Pager({ offset, size, total, onGo }: { offset: number; size: number; total: number; onGo: (offset: number) => void }) {
  if (total <= size) return null;
  return (
    <div className="flex items-center justify-end gap-2 text-sm text-muted-foreground tabular-nums">
      <span>
        {count(offset + 1)}–{count(Math.min(offset + size, total))} of {count(total)}
      </span>
      <Button disabled={offset === 0} onClick={() => onGo(Math.max(0, offset - size))}>
        Newer
      </Button>
      <Button disabled={offset + size >= total} onClick={() => onGo(offset + size)}>
        Older
      </Button>
    </div>
  );
}

/**
 * One thing a list can be narrowed by, in the filter panel: a short list of choices, one of them on. The first is
 * "any". A `null` between two draws a rule, as in `Select`.
 */
export function FilterGroup<T extends string>({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: T;
  options: readonly (readonly [T, string] | null)[];
  onChange: (value: T) => void;
}) {
  return (
    <fieldset className="flex flex-col gap-1">
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      {options.map((option, index) => {
        if (option === null) return index > 0 && index < options.length - 1 ? <hr key={`rule ${index}`} className="my-1 border-t border-(--rule)" /> : null;
        const [key, text] = option;
        return (
          <button
            key={key}
            type="button"
            role="radio"
            aria-checked={key === value}
            className="press -mx-2 flex min-h-7 cursor-pointer items-center gap-2 px-2 text-left text-sm text-muted-foreground hover:bg-(--fill) hover:text-foreground aria-checked:font-medium aria-checked:text-foreground"
            onClick={() => onChange(key)}
          >
            <span className="min-w-0 flex-1 truncate">{text}</span>
            {key === value ? <CheckIcon aria-hidden className="size-3.5 shrink-0" /> : null}
          </button>
        );
      })}
    </fieldset>
  );
}
