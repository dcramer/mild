'use client';
import { useSyncExternalStore } from 'react';
import { type ManageState, api } from './api/endpoints.ts';
import { keys } from './api/keys.ts';
import { queryClientFor } from './api/query.ts';
import { ask } from './copy.ts';

/**
 * Past this since Mild last looked at a mailbox, it is later than it ever is when well: its looks are 10 minutes apart at
 * most, and a tick and a pass on top. Something is holding it up, so the time is drawn yellow.
 */
export const LATE_MS = 15 * 60_000;
/** How long the page waits on a pass a press began before it stops saying it is checking; the pass goes on. */
const WAIT_MS = 30_000;
/** How often Settings' data is asked for while waiting on that pass. */
const ASK_MS = 1_500;

/** When Mild last looked at the mailboxes shown: the oldest of them, so one that stopped is not hidden by the rest. */
export function lastChecked(accounts: ManageState['accounts']): number | null {
  const at = accounts.map((a) => a.checkedAt);
  return at.length === 0 || at.some((t) => t === null) ? null : Math.min(...(at as number[]));
}

let going: Promise<void> | null = null;
/** The check under way is one the page began itself, on opening late (`checkGmail(true)`). */
let byOpening = false;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};
const changed = () => {
  for (const listener of listeners) listener();
};

/** Whether a check this page asked for is under way. */
export const useChecking = () =>
  useSyncExternalStore(
    subscribe,
    () => going !== null,
    () => false,
  );

let shownAt = 0;
const shownAgain = (changed: () => void) => {
  const shown = () => {
    if (document.visibilityState !== 'visible') return;
    shownAt = Date.now();
    changed();
  };
  document.addEventListener('visibilitychange', shown);
  return () => document.removeEventListener('visibilitychange', shown);
};

/** When the page was opened, or last shown again after being away: what it showed from before then is being asked for again. */
export const useShownAt = () =>
  useSyncExternalStore(
    shownAgain,
    () => shownAt || Math.round(performance.timeOrigin),
    () => 0,
  );

/** The opening (`useShownAt`) last seen to, so one opening begins at most one check. */
let lookedFor = 0;

/** For this opening, unless already seen to: have Mild look now if what the page showed was `late`. */
export function checkOnOpen(shown: number, late: boolean): void {
  if (lookedFor === shown) return;
  lookedFor = shown;
  if (late) void checkGmail(true).catch(() => {});
  else changed();
}

/** Whether this opening is yet to be seen to (`checkOnOpen`), or the check it began is under way. */
export const useCatchingUp = (shown: number) =>
  useSyncExternalStore(
    subscribe,
    () => lookedFor !== shown || (going !== null && byOpening),
    () => false,
  );

const manage = () => queryClientFor().query({ queryKey: [keys.manage], queryFn: ({ signal }) => api.manage(signal), staleTime: 0 });

/**
 * Have Mild look at Gmail now, and settle once what it found is here: at once when the look found nothing, else once
 * the last check of each mailbox a pass was begun over is past the press, which that pass writes as it ends. Pressed again
 * meanwhile, it is the same check. Mild holds each mailbox to a look a minute, so a press within that only settles.
 * `onOpen`: the page began it itself, having opened on a late time.
 */
export function checkGmail(onOpen = false): Promise<void> {
  if (going) return going;
  byOpening = onOpen;
  going = (async () => {
    const pressed = Date.now();
    try {
      const { passing, at } = await api.look();
      const behind = (state: ManageState) => state.accounts.some((a) => passing.includes(a.id) && (a.checkedAt ?? 0) < at);
      for (let state = await manage(); behind(state) && Date.now() - pressed < WAIT_MS; state = await manage())
        await new Promise((done) => setTimeout(done, ASK_MS));
      ask();
      await queryClientFor().invalidateQueries({ queryKey: [keys.manage] });
    } finally {
      going = null;
      changed();
    }
  })();
  changed();
  return going;
}
