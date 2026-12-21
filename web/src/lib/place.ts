import { useEffect, useLayoutEffect } from 'react';
import { scroller, scrollEvents } from './scroller.ts';

const KEY = 'sift:place';
/** What the reader does that says they have moved on from where the page was. */
const MOVED = ['wheel', 'touchstart', 'keydown', 'pointerdown'] as const;
/** How long a list is waited for to grow back to where it was. */
const WAIT_MS = 10_000;
/** How many addresses' places are kept, the latest. */
const KEPT = 50;

const here = () => window.location.pathname + window.location.search;

function kept(): Record<string, number> {
  try {
    const all = JSON.parse(window.sessionStorage.getItem(KEY) ?? '{}') as unknown;
    return typeof all === 'object' && all !== null && !Array.isArray(all) ? (all as Record<string, number>) : {};
  } catch {
    return {};
  }
}

// For the page's life, not the frame's: the frame is drawn anew for some screens (a sender's), and Back to the one before
// must still find where it was.
let places: Record<string, number> | null = null;
const placesNow = () => (places ??= kept());
/** The screen last drawn, and the one Back or Forward last went to, until it is drawn. */
let shown: string | null = null;
let traversed: string | null = null;
// Told before the address changes, where the browser can say (the Navigation API): by `popstate` Next.js has drawn it.
if (typeof window !== 'undefined') {
  const going = (to: string) => (traversed = new URL(to, window.location.href).pathname);
  if (window.navigation as Navigation | undefined)
    window.navigation.addEventListener('navigate', (event) => event.navigationType === 'traverse' && going(event.destination.url));
  else window.addEventListener('popstate', () => going(window.location.href), { capture: true });
}

/**
 * Scrolls to `y` as what is on the page grows back to reach it, a list read a page at a time reading the next as each
 * end is reached, until it is there or the reader moves. Returns what stops it.
 */
export function reach(y: number): () => void {
  const scrolls = scroller();
  const go = () => {
    scrolls.scrollTo(0, y);
    if (Math.abs(scrolls.scrollTop - y) < 2) stop();
  };
  const grows = new ResizeObserver(go);
  const timer = setTimeout(() => stop(), WAIT_MS);
  function stop() {
    grows.disconnect();
    clearTimeout(timer);
    for (const event of MOVED) window.removeEventListener(event, stop);
  }
  for (const part of scrolls === document.documentElement ? [document.body] : scrolls.children) grows.observe(part);
  for (const event of MOVED) window.addEventListener(event, stop, { passive: true });
  return stop;
}

/**
 * Where each address was scrolled to, kept for this tab: taken up again after a reload, and on Back or Forward to
 * another screen. Going to another screen any other way starts at its top. The page scrolls its own scroller, which a
 * browser does not restore, and the list is fetched after the screen is drawn, too short then to scroll to where it was.
 * Only the reader's own scrolling is kept: a screen being replaced moves its scroller too, under the address it is leaving.
 */
export function useKeptPlace(pathname: string) {
  useEffect(() => {
    const scrolls = scroller();
    const events = scrollEvents(scrolls);
    let theirs = false;
    const scrolling = (event: Event) => (theirs = !(event instanceof KeyboardEvent && event.key === 'Enter'));
    const pressing = () => (theirs = false);
    const moved = () => {
      if (!theirs) return;
      const all = placesNow();
      delete all[here()];
      all[here()] = Math.round(scrolls.scrollTop);
    };
    const keep = () => {
      try {
        window.sessionStorage.setItem(KEY, JSON.stringify(Object.fromEntries(Object.entries(placesNow()).slice(-KEPT))));
      } catch {
        // Not kept: a reload starts at the top.
      }
    };
    const hidden = () => document.visibilityState === 'hidden' && keep();
    const inputs = [
      ['wheel', scrolling],
      ['touchmove', scrolling],
      ['keydown', scrolling],
      ['pointerdown', pressing],
      ['touchstart', pressing],
    ] as const;
    for (const [event, then] of inputs) window.addEventListener(event, then, { passive: true, capture: true });
    events.addEventListener('scroll', moved, { passive: true });
    window.addEventListener('pagehide', keep);
    document.addEventListener('visibilitychange', hidden);
    return () => {
      for (const [event, then] of inputs) window.removeEventListener(event, then, { capture: true });
      events.removeEventListener('scroll', moved);
      window.removeEventListener('pagehide', keep);
      document.removeEventListener('visibilitychange', hidden);
    };
  }, []);

  useLayoutEffect(() => {
    const was = shown;
    shown = pathname;
    if (was === pathname) return;
    if (was === null) {
      const [loaded] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
      const y = placesNow()[here()];
      return loaded?.type === 'reload' && y ? reach(y) : undefined;
    }
    const back = traversed === pathname;
    traversed = null;
    if (!back) {
      scroller().scrollTo(0, 0);
      return;
    }
    const to = placesNow()[here()];
    return to ? reach(to) : undefined;
  }, [pathname]);
}
