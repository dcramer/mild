'use client';
import { ChevronDownIcon, Trash2Icon } from 'lucide-react';
import { type ComponentProps, type ReactNode, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import type { Party } from '@/lib/addresses.ts';
import { caretRect } from '@/lib/caret.ts';
import { mentionAt, named } from '@/lib/mentions.ts';
import { MentionList } from './mention-list.tsx';
import type { Suggest } from './people-list.tsx';
import { Button } from './button.tsx';
import { Select } from './select.tsx';
import { TextArea } from './field.tsx';
import { Tooltip } from './tooltip.tsx';

/**
 * Mail being written in place at the foot of a conversation (Reply, Reply all, Forward), framed as one thing: `menu`
 * says what it is and changes it, `about` says which message it answers when that is not the newest, `to` sums up whom
 * it goes to while its lines are folded, then its `DraftLine`s, its `DraftText`, and Send and
 * `DiscardButton` (`actions`) along its foot. It brings itself into view as it opens, under however much conversation
 * is above it.
 */
export function ReplyBox({
  label,
  about,
  menu,
  to,
  actions,
  children,
}: {
  label: string;
  about?: ReactNode;
  /** What it is (Reply, Forward) as a menu that changes it, before `about`. */
  menu?: ReactNode;
  /**
   * Whom it goes to, as Gmail sums a reply's recipients up while its From, To, Cc and Bcc lines are folded away: a To
   * line of their names, which a press opens, with a press for each of Cc and Bcc not yet open (`lines`), which opens
   * them and enters that one.
   */
  to?: { names: string; lines: readonly ('cc' | 'bcc')[]; onOpen: (line?: 'cc' | 'bcc') => void };
  actions: ReactNode;
  children: ReactNode;
}) {
  const own = useRef<HTMLElement>(null);
  // Braced: a browser may answer a scroll with a promise, which React would take for the effect's cleanup.
  useEffect(() => {
    own.current?.scrollIntoView({ block: 'nearest' });
  }, []);
  return (
    <section ref={own} aria-label={label} className="sheet mt-2 ml-(--past-avatar) flex scroll-mb-6 flex-col phone:ml-0">
      {menu || about ? (
        <div className="flex min-w-0 items-center gap-x-2 px-(--gutter) pt-2 text-sm text-muted-foreground">
          {menu ? <div className="-ml-2 shrink-0">{menu}</div> : null}
          {about ? <p className="min-w-0 truncate py-1">{about}</p> : null}
        </div>
      ) : null}
      {to ? (
        <DraftLines>
          <DraftLine label="To">
            <Button
              variant="quiet"
              className="-ml-2 min-w-0 flex-1 justify-start px-2 font-normal text-foreground"
              aria-label={`To ${to.names}: show who it goes to`}
              onClick={() => to.onOpen()}
            >
              <span className="truncate">{to.names}</span>
            </Button>
            <AddLines lines={to.lines} onAdd={to.onOpen} />
          </DraftLine>
        </DraftLines>
      ) : null}
      {children}
      <div className="flex items-center gap-2 px-(--gutter) pt-2 pb-(--gutter)">{actions}</div>
    </section>
  );
}

/** What a reply is (Reply, Reply to all, Forward), as the trigger of the `menu` at the head of its `ReplyBox`. */
export function DraftKind({ children }: { children: ReactNode }) {
  return (
    <span className="flex h-(--control) items-center gap-1 px-2 font-semibold text-foreground">
      <span>{children}</span>
      <ChevronDownIcon aria-hidden className="size-3.5" />
    </span>
  );
}

/**
 * A draft's `DraftLine`s, on one grid: every name in a column as wide as the widest shown, so what follows starts
 * where the message head's does, the same gap after the name. A dashed rule under the last, above the text.
 */
export function DraftLines({ children }: { children: ReactNode }) {
  return <div className="row grid grid-cols-[max-content_minmax(0,1fr)] gap-x-3">{children}</div>;
}

/** The presses at the end of To that add a Cc or Bcc line, the last one's word ending at the draft's edge. */
export function AddLines({ lines, onAdd }: { lines: readonly ('cc' | 'bcc')[]; onAdd: (line: 'cc' | 'bcc') => void }) {
  if (lines.length === 0) return null;
  return (
    <span className="-mr-2 flex shrink-0">
      {lines.map((line) => (
        <Button key={line} variant="quiet" className="px-2" onClick={() => onAdd(line)}>
          {line === 'cc' ? 'Cc' : 'Bcc'}
        </Button>
      ))}
    </span>
  );
}

/**
 * One of a draft's lines above its text (From, To, Cc, Subject), in its `DraftLines`: its name in quiet ink, firm while
 * it is typed in, then its control (an `Input bare`, or a `Select`), then whatever adds a line (`AddLines`). What is
 * wrong with it under them. A dashed rule under each.
 */
export function DraftLine({ label, error, children }: { label: string; error?: string | null; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="row group/line col-span-full grid grid-cols-subgrid items-start px-(--gutter) py-1">
      {/* The label and any presses keep to the first line, level with the first of what wraps (To's chips). */}
      <span id={id} className="flex min-h-(--control) items-center text-sm text-muted-foreground group-focus-within/line:text-foreground">
        {label}
      </span>
      <div className="flex min-h-(--control) min-w-0 items-start gap-2 [&>*]:min-h-(--control)">{children}</div>
      {error ? <p className="col-start-2 pb-1.5 text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

/**
 * The From line, always drawn while a draft's lines are: which address it goes from is never a guess. A `Select` of
 * `addresses` when there is a choice, otherwise the one address as text.
 */
export function DraftFrom({ value, addresses, onChange }: { value: string; addresses: readonly string[]; onChange: (address: string) => void }) {
  return (
    <DraftLine label="From">
      {addresses.length > 1 ? (
        <Select label="From" value={value} options={addresses.map((a) => [a, a] as const)} onChange={onChange} />
      ) : (
        <span className="flex min-w-0 items-center text-sm">
          <span className="truncate">{value}</span>
        </span>
      )}
    </DraftLine>
  );
}

/** A pause in typing before people are asked for, as `Recipients` pauses. */
const PAUSE_MS = 120;

/**
 * What is being written, under its lines: at reading size with no outline of its own, since the draft's frame or panel is
 * its edge. With `mentions`, @ or + at the start of a word and the start of a name lists who it may be under the cursor,
 * as Gmail's do: ↑ and ↓ move through them, Enter or Tab picks one, Escape or a space closes them, and a pick (by the
 * keys or the pointer) is `onName`, given the text with their name after the sign. On a phone the list is the same,
 * flipped above the line where the keyboard leaves no room under it.
 */
export function DraftText({
  mentions,
  ref,
  onKeyDown,
  onSelect,
  onChange,
  ...props
}: Omit<ComponentProps<typeof TextArea>, 'bare' | 'value'> & {
  value: string;
  mentions?: {
    suggest: Suggest;
    onName: (text: string, who: Party) => void;
  };
}) {
  const own = useRef<HTMLTextAreaElement | null>(null);
  const list = useId();
  const [cursor, setCursor] = useState<number | null>(null);
  const [found, setFound] = useState<{ words: string; parties: Party[] }>({ words: '', parties: [] });
  const [highlighted, setHighlighted] = useState(0);
  // The mention Escape or a press elsewhere closed, by where its sign is, so it stays closed while it is typed on.
  const [closed, setClosed] = useState<number | null>(null);
  // Where the cursor goes once a pick is in the text.
  const placed = useRef<number | null>(null);

  const mention = mentions && cursor !== null ? mentionAt(props.value, cursor) : null;
  const words = mention?.words ?? '';
  const suggest = mentions?.suggest;
  useEffect(() => {
    if (!suggest || words === '') return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      suggest(words, controller.signal).then(
        (parties) => {
          setFound({ words, parties });
          setHighlighted(0);
        },
        () => {},
      );
    }, PAUSE_MS);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [words, suggest]);

  useLayoutEffect(() => {
    if (placed.current === null || !own.current) return;
    own.current.setSelectionRange(placed.current, placed.current);
    placed.current = null;
  });

  // What was found for an earlier word stays up while the next is asked for, as `Recipients` keeps its list.
  const parties = mention && closed !== mention.at ? found.parties : [];
  const open = parties.length > 0;
  const pick = (who: Party) => {
    if (!mention || !mentions) return;
    const next = named(props.value, mention, who);
    placed.current = next.cursor;
    setCursor(next.cursor);
    setFound({ words: '', parties: [] });
    mentions.onName(next.text, who);
  };
  const read = (area: HTMLTextAreaElement) => setCursor(area.selectionStart === area.selectionEnd ? area.selectionStart : null);
  const at = mention?.at;

  return (
    <>
      <TextArea
        bare
        ref={(area) => {
          own.current = area;
          if (typeof ref === 'function') return ref(area);
          if (ref) ref.current = area;
        }}
        {...(mentions
          ? {
              // A textbox still, as a combobox is one line: what it suggests is said by the option it points at.
              'aria-controls': list,
              'aria-autocomplete': 'list' as const,
              ...(open ? { 'aria-activedescendant': `${list}-${highlighted}` } : {}),
            }
          : {})}
        onSelect={(event) => {
          read(event.currentTarget);
          onSelect?.(event);
        }}
        onChange={(event) => {
          read(event.currentTarget);
          onChange?.(event);
        }}
        onKeyDown={(event) => {
          if (open && !event.nativeEvent.isComposing) {
            const moves: Record<string, number> = { ArrowDown: 1, ArrowUp: -1 };
            if (event.key in moves) {
              event.preventDefault();
              setHighlighted((was) => (was + (moves[event.key] ?? 0) + parties.length) % parties.length);
              return;
            }
            if ((event.key === 'Enter' && !(event.metaKey || event.ctrlKey)) || event.key === 'Tab') {
              event.preventDefault();
              const who = parties[highlighted];
              if (who) pick(who);
              return;
            }
            if (event.key === 'Escape') {
              // Only the list closes, not the composer around it.
              event.preventDefault();
              event.stopPropagation();
              setClosed(at ?? null);
              return;
            }
          }
          onKeyDown?.(event);
        }}
        {...props}
      />
      <MentionList
        list={list}
        parties={parties}
        highlighted={highlighted}
        onHighlight={setHighlighted}
        onPick={pick}
        onClose={() => setClosed(at ?? null)}
        anchor={() => (own.current && at !== undefined ? caretRect(own.current, at) : new DOMRect())}
      />
    </>
  );
}

/**
 * Under a reply's text, the signature and the message it answers, quoted, as they will go, folded behind ••• as Gmail
 * trims them; a press puts them in the text, to edit.
 */
export function Trimmed({ onShow }: { onShow: () => void }) {
  return (
    <div className="px-(--gutter) pb-1">
      <Tooltip says="Show trimmed content">
        <Button variant="quiet" className="-ml-2 h-auto px-2 tracking-widest" aria-label="Show trimmed content" onClick={onShow}>
          •••
        </Button>
      </Tooltip>
    </div>
  );
}

/**
 * Under new mail's text, the signature as it will go, faint, as Gmail draws one in its draft; a press puts it in the text,
 * to edit.
 */
export function DraftSignature({ text, onEdit }: { text: string; onEdit: () => void }) {
  return (
    <div className="px-(--gutter) pb-3">
      <Tooltip says="Edit signature">
        <button
          type="button"
          className="cursor-text text-left text-reading leading-relaxed whitespace-pre-wrap text-muted-foreground hover:text-foreground"
          onClick={onEdit}
        >
          {`-- \n${text}`}
        </button>
      </Tooltip>
    </div>
  );
}

/**
 * Drops what is being written: a quiet trash can at the end of a draft's presses. Not a `DeleteButton`: the toast it
 * leaves has Undo, which brings the draft back.
 */
export function DiscardButton({ onClick }: { onClick: () => void }) {
  return (
    <Tooltip says="Discard" className="-mr-2 ml-auto">
      <Button variant="quiet" size="icon" aria-label="Discard" onClick={onClick}>
        <Trash2Icon aria-hidden />
      </Button>
    </Tooltip>
  );
}

/**
 * In a draft's place, what has to be allowed before it can be written (Google letting Mild send from a mailbox): what
 * is missing, as a name, and one line on how it is put right. The press that does it goes with the draft's actions.
 */
export function DraftBlocked({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 px-(--gutter) pt-4 pb-3">
      <h3 className="name">{title}</h3>
      <p className="text-sm text-muted-foreground">{children}</p>
    </div>
  );
}
