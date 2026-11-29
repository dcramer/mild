'use client';
import { RefreshCwIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '@/lib/utils.ts';
import { Ago } from './ago.tsx';
import { Tooltip } from './tooltip.tsx';

/**
 * When Mild last looked at Gmail, which looks now when pressed: "41m" under its icon in the rail (`stacked`), "41 min ago"
 * on a line. The icon turns while `checking`, the time staying as it was, so nothing around it moves; yellow once `late`, the time Mild is later than it ever is when well.
 * `says` is each mailbox's time, when pointed at. With `at` null Mild has not looked yet. In the rail the time keeps one width, so the column under it stays still as it changes.
 */
export function Checked({
  at,
  checking,
  late,
  stacked = false,
  says,
  onPress,
}: {
  at: number | null;
  checking: boolean;
  late: boolean;
  stacked?: boolean;
  says: ReactNode;
  onPress: () => void;
}) {
  return (
    <Tooltip says={checking ? null : says} side={stacked ? 'right' : undefined}>
      <button
        type="button"
        aria-busy={checking || undefined}
        onClick={onPress}
        className={cn(
          'press flex cursor-pointer items-center rounded-(--corner) whitespace-nowrap tabular-nums transition-colors duration-(--motion-color) hover:bg-(--fill) hover:text-foreground',
          stacked ? '-mx-1 -my-1.5 flex-col gap-1 px-1 py-1.5' : '-mx-1.5 -my-1 gap-1.5 px-1.5 py-1',
          late && !checking && 'text-highlight hover:text-highlight',
        )}
      >
        <RefreshCwIcon aria-hidden className={cn('size-3.5', checking && 'turning')} />
        <span className="sr-only">
          {checking ? 'Checking Gmail' : 'Check Gmail now'},{' '}
          {at === null ? (
            'not checked yet'
          ) : (
            <>
              last checked <Ago at={at} />
            </>
          )}
        </span>
        <span aria-hidden className={cn(stacked && 'w-8 text-center')}>
          {at === null ? stacked ? '–' : 'Not yet' : <Ago at={at} short={stacked} />}
        </span>
      </button>
    </Tooltip>
  );
}
