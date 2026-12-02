import type { LucideIcon } from 'lucide-react';
import type { ComponentProps, ReactNode } from 'react';
import { cn } from '@/lib/utils.ts';
import { Tooltip } from './tooltip.tsx';
import { Anchor } from './anchor.tsx';

/** A stroke of highlighter. It means "look here", so a screen has few of them. */
export function Highlight({ children, className }: { children: ReactNode; className?: string }) {
  return <span className={cn('hl', className)}>{children}</span>;
}

/** "Draft", after who wrote a conversation the reader has begun an answer to, as Gmail marks one: yellow, since it waits on them. */
export function DraftWord() {
  return <span className="text-highlight">Draft</span>;
}

/** The name, always highlighted. */
export function Wordmark({ size = 'md' }: { size?: 'md' | 'lg' }) {
  return (
    <span className={cn('wordmark', size === 'lg' && 'large')}>
      <span className="hl mx-0 px-[0.35em] py-[0.08em]">mild</span>
    </span>
  );
}

/**
 * Mild's icon, the app's own (`public/icons/icon.svg`) without its ground: an i in ink, its dot a stroke of highlighter.
 * As tall as a section's tile, for the top of the rail, which is too narrow for the name.
 */
export function Emblem() {
  return (
    <svg aria-hidden viewBox="0 0 32 32" className="size-10">
      <g transform="translate(-1.2 0.6) rotate(16 16 17)">
        <rect x="12.75" y="13.4" width="6.5" height="14" rx="3.25" className="fill-foreground" />
        <path d="M12.4 4.9 19 4.2 20 5.2 20.6 10.8 13.9 11.5 12.9 10.5Z" className="fill-highlight" />
      </g>
    </svg>
  );
}

/** A word a search found by, whole or as the start of one, as Inbox's search gives them back. */
export interface Found {
  word: string;
  start: boolean;
}

/** A word as search reads it: lowercased, accents taken off. */
const plainWord = (word: string) => word.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase();

/**
 * `text` with every occurrence of `term` highlighted, as a search result would be marked by hand; or, given `words`, each
 * word of it that a search found by, whole, case and accents aside, as Gmail marks what it found.
 */
export function Marked({ text, term, words }: { text: string; term?: string; words?: readonly Found[] }) {
  if (words) {
    if (words.length === 0) return <>{text}</>;
    const parts: ReactNode[] = [];
    let from = 0;
    for (const run of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu)) {
      const word = plainWord(run[0]);
      if (!words.some((w) => word === w.word || (w.start && word.startsWith(w.word)))) continue;
      if (run.index > from) parts.push(text.slice(from, run.index));
      parts.push(
        <mark key={run.index} className="hl mx-0 px-0">
          {run[0]}
        </mark>,
      );
      from = run.index + run[0].length;
    }
    parts.push(text.slice(from));
    return <>{parts}</>;
  }
  const needle = term?.trim().toLowerCase();
  if (!needle) return <>{text}</>;
  const parts: ReactNode[] = [];
  const haystack = text.toLowerCase();
  let from = 0;
  for (let at = haystack.indexOf(needle); at !== -1; at = haystack.indexOf(needle, from)) {
    if (at > from) parts.push(text.slice(from, at));
    parts.push(
      <mark key={at} className="hl mx-0 px-0.5">
        {text.slice(at, at + needle.length)}
      </mark>,
    );
    from = at + needle.length;
  }
  parts.push(text.slice(from));
  return <>{parts}</>;
}

/** Something typed or pasted: a command, an address, a setting. */
export function Code({ children }: { children: ReactNode }) {
  return <code className="rounded-[2px] bg-foreground/8 px-[0.35em] py-[0.1em] font-mono text-[0.9em]">{children}</code>;
}

/**
 * One thing about what it follows, as a small icon after it, said in words when pointed at. `look` is yellow. `said`
 * puts the words beside the icon instead, where they are the point (under a sender's name on their own page).
 */
export function Hint({ icon: Icon, says, tone = 'plain', said }: { icon: LucideIcon; says: string; tone?: 'plain' | 'look'; said?: boolean }) {
  if (said)
    return (
      <span>
        <Icon
          aria-hidden
          className={cn('mr-1.5 inline size-3.5 align-[-0.125em]', tone === 'look' ? 'text-highlight' : 'text-muted-foreground')}
          strokeWidth={2.25}
        />
        {says}
      </span>
    );
  return (
    <Tooltip says={says} className={cn('inline-flex shrink-0', tone === 'look' ? 'text-highlight' : 'text-muted-foreground')}>
      <Icon aria-hidden className="size-3.5" strokeWidth={2.25} />
      <span className="sr-only">{says}</span>
    </Tooltip>
  );
}

/**
 * A link inside text or a cell: underlined, so it reads as one without colour. `away` opens another
 * site in a new tab, so the reader comes back to where they were.
 */
export function TextLink({ href, away, children, className }: { href: string; away?: boolean; children: ReactNode; className?: string }) {
  return (
    <Anchor
      href={href}
      {...(away ? { target: '_blank', rel: 'noreferrer' } : {})}
      className={cn('underline decoration-foreground/35 underline-offset-[0.2em] hover:decoration-foreground', className)}
    >
      {children}
    </Anchor>
  );
}

/** A press inside text, drawn as a `TextLink` is. On a touch screen it reaches a finger's height above and below the line. */
export function TextPress({ onPress, children, ...rest }: { onPress: () => void; children: ReactNode } & Pick<ComponentProps<'button'>, 'aria-expanded'>) {
  return (
    <button
      type="button"
      onClick={onPress}
      className="cursor-pointer underline decoration-foreground/35 underline-offset-[0.2em] hover:decoration-foreground focus-visible:decoration-foreground pointer-coarse:-my-3 pointer-coarse:py-3"
      {...rest}
    >
      {children}
    </button>
  );
}

/**
 * A key on the keyboard, drawn as a small keycap beside the control it presses. `ink` is for a cap on a
 * filled control (the highlighted button, the choice that is on), where it takes the control's own ink.
 */
export function Kbd({ children, tone, className }: { children: ReactNode; tone?: 'ink'; className?: string }) {
  return (
    <kbd
      className={cn(
        'inline-flex h-[1.5em] min-w-[1.5em] items-center justify-center rounded-(--cut) border px-[0.35em] font-mono text-label leading-none font-normal',
        tone === 'ink' ? 'border-current/40 opacity-80' : 'border-(--frame) text-muted-foreground',
        className,
      )}
    >
      {children}
    </kbd>
  );
}

/** A word in yellow ink for what is left to the reader, inside a line ("Not sure"). Like every yellow, few on a screen. */
export function Look({ children }: { children: ReactNode }) {
  return <span className="font-semibold text-highlight">{children}</span>;
}
