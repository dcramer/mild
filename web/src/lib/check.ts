'use client';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { type ManageState, api } from './api/endpoints.ts';
import { keys } from './api/keys.ts';
import { queryClientFor } from './api/query.ts';
import { ask } from './copy.ts';

/**
 * Past this since Mild last looked at a mailbox, it is later than it ever is when well: its looks are 10 minutes apart at
 * most, and a tick and a pass on top. Something is holding it up, so the time is drawn yellow.
 */
export const LATE_MS = 15 * 60_000;
/** Away this long, the page has Mild look at Gmail when it is opened or shown again, as a mail app does. */
const AWAY_MS = 2 * 60_000;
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

const manage = () => queryClientFor().query({ queryKey: [keys.manage], queryFn: ({ signal }) => api.manage(signal), staleTime: 0 });

/**
 * Have Mild look at Gmail now, and settle once what it found is here: at once when the look found nothing, else once
 * the last check of each mailbox a pass was begun over is past the press, which that pass writes as it ends. Pressed again
 * meanwhile, it is the same check. Mild holds each mailbox to a look a minute, so a press within that only settles.
 */
export function checkGmail(): Promise<void> {
  going ??= (async () => {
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

/**
 * Check Gmail once as the page opens, and as it is shown again, when Mild last looked more than two minutes ago: not
 * while it stays open, which the tick keeps up with.
 */
export function useCheckWhenBack(accounts: ManageState['accounts'] | undefined) {
  const latest = useRef(accounts);
  useEffect(() => void (latest.current = accounts));
  const known = accounts !== undefined;
  useEffect(() => {
    if (!known) return;
    const back = () => {
      const shown = latest.current;
      if (!shown || shown.length === 0 || document.visibilityState !== 'visible') return;
      const at = lastChecked(shown);
      if (at === null || Date.now() - at > AWAY_MS) void checkGmail().catch(() => {});
    };
    back();
    document.addEventListener('visibilitychange', back);
    return () => document.removeEventListener('visibilitychange', back);
  }, [known]);
}
