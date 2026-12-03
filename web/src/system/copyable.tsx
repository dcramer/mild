'use client';
import { CheckIcon, CopyIcon } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useStarted } from '@/lib/started.ts';
import { cn } from '@/lib/utils.ts';
import { Tooltip } from './tooltip.tsx';

/** How long a press shows it copied. */
const COPIED_MS = 1500;

/** A press that puts `value` on the clipboard, and whether it just did; none until the page has started. */
function useCopy(value: string) {
  const [copied, setCopied] = useState(false);
  // The clipboard is only offered to pages on localhost or HTTPS, which the server cannot tell: it draws no button.
  const clipboard = useStarted() ? (navigator.clipboard as Clipboard | undefined) : undefined;
  const copy = clipboard
    ? () =>
        void clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), COPIED_MS);
        })
    : null;
  return { copy, copied };
}

/** A value the reader has to carry somewhere else, whole: a command to run, an address to register. */
export function Copyable({ value, label }: { value: string; label: string }) {
  const { copy, copied } = useCopy(value);
  return (
    <div className="flex items-stretch bg-(--fill)">
      <code className="min-w-0 flex-1 px-3 py-2 font-mono text-sm leading-relaxed break-all select-all">{value}</code>
      {copy ? (
        <button
          type="button"
          aria-label={copied ? 'Copied' : `Copy ${label}`}
          className="flex w-9 shrink-0 cursor-pointer items-center justify-center text-muted-foreground hover:bg-(--fill) hover:text-foreground"
          onClick={copy}
        >
          {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
        </button>
      ) : null}
    </div>
  );
}

/**
 * An email address said in a line (`children`, usually its link), with a press after it that copies `value`. The press
 * shows while the pointer is on the address or it has focus, and always on a touch screen, which has no pointer to
 * rest. It keeps its room while hidden, so nothing moves as it shows. Not for a list of many: a column of copy
 * buttons is noise. `truncate` cuts a long address to its line rather than wrapping it.
 */
export function CopiesAddress({ value, truncate = false, children }: { value: string; truncate?: boolean; children: ReactNode }) {
  const { copy, copied } = useCopy(value);
  return (
    <span className="group/copies inline-flex max-w-full min-w-0 items-center">
      <span className={cn('min-w-0', truncate && 'truncate')}>{children}</span>
      {copy ? (
        <Tooltip says={copied ? 'Copied' : 'Copy address'} className="flex shrink-0">
          <button
            type="button"
            aria-label={copied ? 'Copied' : `Copy ${value}`}
            onClick={copy}
            className={cn(
              '-my-1 ml-0.5 flex size-6 cursor-pointer items-center justify-center rounded-(--corner) text-muted-foreground hover:bg-(--fill) hover:text-foreground',
              'transition-opacity duration-(--motion-hint) pointer-coarse:-my-2 pointer-coarse:size-8',
              !copied && 'opacity-0 group-hover/copies:opacity-100 focus-visible:opacity-100 pointer-coarse:opacity-100',
            )}
          >
            {copied ? <CheckIcon aria-hidden className="size-3.5" /> : <CopyIcon aria-hidden className="size-3.5" />}
          </button>
        </Tooltip>
      ) : null}
    </span>
  );
}
