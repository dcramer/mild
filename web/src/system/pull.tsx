'use client';
import { ArrowDownIcon, CheckIcon, RefreshCwIcon } from 'lucide-react';
import { type CSSProperties, type ReactNode, useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils.ts';
import { PHONE_LAYOUT } from '@/lib/motion.ts';
import { scroller } from '@/lib/scroller.ts';
import { useTouch } from './touch.ts';

/** How far the list must be pulled, after the drag's resistance, for letting go to refresh. */
const ARMED_PX = 64;
/** Where the list rests while it refreshes: the indicator's height. */
const HOLD_PX = 52;
/** The most it moves however far the finger goes. */
const MAX_PX = 112;
/** A drag this far that is more sideways than down is a row's swipe, not a pull. */
const DECIDE_PX = 8;
/** How long what the refresh found stays before the list goes back up. */
const SAID_MS = 900;

/** Moves less the further it goes, as a phone's own lists do. */
const resisted = (dy: number) => MAX_PX * (1 - Math.exp(-dy / (MAX_PX * 1.6)));

type Phase = 'rest' | 'pulling' | 'armed' | 'busy' | 'said';

/**
 * Pull down from the top of a phone's list to refresh it, as a mail app's: the list follows the finger with less and less
 * give, says what letting go will do, and once let go past the line rests a little down, saying it is busy, until
 * `onRefresh` settles, then says what it found and goes back up. Sideways drags are left to a row's `Swipe`. Only on a
 * touch screen in the phone's layout; elsewhere it is its children alone. `idle` is what shows while pulling short of
 * the line ("Checked 4 min ago"); `onRefresh` answers what to say once done ("Up to date"), and is never called twice
 * at once. `frozen` draws a phase still, for the specimen page.
 */
export function PullToRefresh({
  onRefresh,
  idle,
  look = false,
  busy = 'Checking',
  frozen,
  children,
}: {
  onRefresh: () => Promise<string>;
  idle: ReactNode;
  /** `idle` needs the reader (Mild is late): drawn yellow. */
  look?: boolean;
  busy?: string;
  frozen?: { phase: Exclude<Phase, 'rest'>; px?: number; said?: string };
  children: ReactNode;
}) {
  const touch = useTouch();
  const [phase, setPhase] = useState<Phase>('rest');
  const [said, setSaid] = useState('');
  const moving = useRef<HTMLDivElement>(null);
  const shown = frozen?.phase ?? phase;
  const live = useRef({ phase, onRefresh });
  useEffect(() => void (live.current = { phase, onRefresh }));

  useEffect(() => {
    if (!touch || frozen || !window.matchMedia(PHONE_LAYOUT).matches) return;
    const el = moving.current;
    const list = el?.lastElementChild;
    if (!el || !(list instanceof HTMLElement)) return;
    let from: { x: number; y: number } | null = null;
    let pulling = false;
    let px = 0;
    const place = (to: number, follow: boolean) => {
      px = to;
      el.style.setProperty('--pull', `${to}px`);
      el.style.setProperty('--pulled', String(Math.min(1, to / ARMED_PX)));
      el.dataset['follow'] = follow ? 'true' : 'false';
      // Moved only while pulled: a transform at rest would hold what is fixed inside the list to it.
      if (to > 0) el.dataset['pulled'] = 'true';
    };
    // Unpinned once the list is back, not on a timer: until then iOS can keep drawing the indicator over the page.
    const rest = () => {
      place(0, false);
      const unpin = () => px === 0 && delete el.dataset['pulled'];
      if (parseFloat(getComputedStyle(list).transitionDuration) === 0) {
        unpin();
        return;
      }
      // Cancelled when a pull starts again before it is back.
      const back = (event: TransitionEvent) => {
        if (event.target !== list) return;
        list.removeEventListener('transitionend', back);
        list.removeEventListener('transitioncancel', back);
        unpin();
      };
      list.addEventListener('transitionend', back);
      list.addEventListener('transitioncancel', back);
    };
    const start = (event: TouchEvent) => {
      const { phase } = live.current;
      if (scroller().scrollTop > 0 || phase === 'busy' || phase === 'said' || event.touches.length !== 1) return;
      from = { x: event.touches[0].clientX, y: event.touches[0].clientY };
      pulling = false;
    };
    const move = (event: TouchEvent) => {
      if (!from) return;
      const dx = event.touches[0].clientX - from.x;
      const dy = event.touches[0].clientY - from.y;
      if (!pulling) {
        // Even before it is decided: a first move left to the browser hands it the gesture, and the list bounces under the pull.
        if (dy > 0 && dy >= Math.abs(dx) && event.cancelable) event.preventDefault();
        if (Math.hypot(dx, dy) < DECIDE_PX) return;
        if (dy <= 0 || Math.abs(dx) > dy) {
          from = null;
          return;
        }
        pulling = true;
      }
      // The page itself must not scroll or bounce under the pull.
      if (event.cancelable) event.preventDefault();
      const to = resisted(Math.max(0, dy));
      place(to, true);
      setPhase(to >= ARMED_PX ? 'armed' : 'pulling');
    };
    const end = () => {
      if (!from || !pulling) return void (from = null);
      from = null;
      pulling = false;
      if (px < ARMED_PX) {
        rest();
        setPhase('rest');
        return;
      }
      place(HOLD_PX, false);
      setPhase('busy');
      navigator.vibrate?.(8);
      void live.current
        .onRefresh()
        .catch(() => '')
        .then((words) => {
          setSaid(words);
          setPhase('said');
          setTimeout(() => {
            rest();
            setPhase('rest');
          }, SAID_MS);
        });
    };
    window.addEventListener('touchstart', start, { passive: true });
    window.addEventListener('touchmove', move, { passive: false });
    window.addEventListener('touchend', end);
    window.addEventListener('touchcancel', end);
    return () => {
      window.removeEventListener('touchstart', start);
      window.removeEventListener('touchmove', move);
      window.removeEventListener('touchend', end);
      window.removeEventListener('touchcancel', end);
    };
  }, [touch, frozen]);

  const frozenPx = frozen ? (frozen.px ?? (frozen.phase === 'pulling' ? 40 : frozen.phase === 'armed' ? 80 : HOLD_PX)) : undefined;
  const words = frozen?.said ?? said;
  return (
    <div
      ref={moving}
      className="pull relative"
      data-follow="false"
      {...(frozenPx === undefined ? {} : { 'data-pulled': 'true' })}
      style={frozenPx === undefined ? undefined : ({ '--pull': `${frozenPx}px`, '--pulled': Math.min(1, frozenPx / ARMED_PX) } as CSSProperties)}
    >
      <div
        aria-hidden={shown === 'rest'}
        role="status"
        className={cn(
          'pull-indicator pointer-events-none absolute inset-x-0 top-0 flex items-center justify-center gap-2 text-sm text-muted-foreground',
          shown === 'armed' || shown === 'busy' || shown === 'said' ? 'text-foreground' : null,
        )}
        style={{ height: HOLD_PX }}
      >
        {shown === 'busy' ? (
          <>
            <RefreshCwIcon aria-hidden className="turning size-4" />
            {busy}
          </>
        ) : shown === 'said' ? (
          <>
            <CheckIcon aria-hidden className="size-4" />
            {words || 'Up to date'}
          </>
        ) : shown === 'rest' ? null : (
          <>
            <ArrowDownIcon aria-hidden className={cn('pull-arrow size-4', shown === 'armed' && 'rotate-180', look && shown !== 'armed' && 'text-highlight')} />
            {shown === 'armed' ? 'Release to check' : <span className={cn(look && 'text-highlight')}>{idle}</span>}
          </>
        )}
      </div>
      <div className="pull-moving">{children}</div>
    </div>
  );
}
