'use client';
import { Trash2Icon } from 'lucide-react';
import { type ComponentProps, type ReactNode, useEffect, useId, useRef } from 'react';
import { Button } from './button.tsx';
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
    <section ref={own} aria-label={label} className="sheet mt-2 flex scroll-mb-6 flex-col">
      {menu || about ? (
        <div className="flex min-w-0 items-center gap-x-2 px-(--gutter) pt-2 text-sm text-muted-foreground">
          {menu ? <div className="shrink-0">{menu}</div> : null}
          {about ? <p className="min-w-0 truncate py-1">{about}</p> : null}
        </div>
      ) : null}
      {to ? (
        <DraftLine label="To">
          <Button
            variant="quiet"
            className="-ml-2 min-w-0 flex-1 justify-start px-2 font-normal text-foreground"
            aria-label={`To ${to.names}: show who it goes to`}
            onClick={() => to.onOpen()}
          >
            <span className="truncate">{to.names}</span>
          </Button>
          {to.lines.map((line) => (
            <Button key={line} variant="quiet" onClick={() => to.onOpen(line)}>
              {line === 'cc' ? 'Cc' : 'Bcc'}
            </Button>
          ))}
        </DraftLine>
      ) : null}
      {children}
      <div className="flex items-center gap-2 px-3 pt-1 pb-3">{actions}</div>
    </section>
  );
}

/**
 * One of a draft's lines above its text (From, To, Cc, Subject): its name in quiet ink, firm while it is typed in, then
 * its control (an `Input bare`, or a `Select`), then whatever adds a line (Cc). What is wrong with it under them. A
 * dashed rule under each.
 */
export function DraftLine({ label, error, children }: { label: string; error?: string | null; children: ReactNode }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="row group/line flex flex-col px-(--gutter) py-1">
      {/* The label and any presses keep to the first line, level with the first of what wraps (To's chips). */}
      <div className="flex min-h-(--control) items-start gap-3">
        <span id={id} className="flex min-h-(--control) w-14 shrink-0 items-center text-sm text-muted-foreground group-focus-within/line:text-foreground">
          {label}
        </span>
        <div className="flex min-h-(--control) min-w-0 flex-1 items-start gap-2 [&>*]:min-h-(--control)">{children}</div>
      </div>
      {error ? <p className="pb-1.5 pl-[4.25rem] text-sm text-destructive">{error}</p> : null}
    </div>
  );
}

/** What is being written, under its lines: at reading size with no outline of its own, since the draft's frame or panel is its edge. */
export function DraftText(props: Omit<ComponentProps<typeof TextArea>, 'bare'>) {
  return <TextArea bare {...props} />;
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
    <Tooltip says="Discard" className="ml-auto">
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
