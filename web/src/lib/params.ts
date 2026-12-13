import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { useStarted } from './started.ts';
import { isStale } from './build.ts';

/** The marks this page puts on a history entry: a panel opened over a list, a layer over the page, or a search begun, which Back closes. */
interface Marks {
  panel?: boolean;
  layer?: string;
  search?: boolean;
}

const layerOn = () => ((window.history.state ?? {}) as Marks).layer;
/** Layers' entries a press has handed to wherever it goes next, which takes the entry's place (`handOver`). */
const handed = new Set<string>();
let layers = 0;
/** The entry of a layer just closed, until it is taken off or another layer opening in the same draw takes it over. */
let releasing: string | null = null;

// The query this page last wrote, for the path it wrote it on. Read in its place, since a browser may refuse to
// rewrite the address too often (Safari, while someone types in a search box) and the page must still follow.
let wrote: { path: string; query: string } | null = null;
const listeners = new Set<() => void>();
const changed = () => {
  for (const listener of listeners) listener();
};
const current = () => (wrote && wrote.path === window.location.pathname ? wrote.query : window.location.search.slice(1));
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  window.addEventListener('popstate', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('popstate', listener);
  };
};
/** The query of a layer's entry being taken off, for the entry under it (`leaveLayer`). */
let carrying: string | null = null;
/** What waits on a Back this page asked for (`goBack`), which the browser takes only after the press that asked has drawn. */
let afterBack: (() => void)[] | null = null;
// Registered as this module loads, so it runs before Next.js and the page follow the address: what a layer's entry
// was given reaches the entry under it before anything draws from that entry's own, which may name the layer again.
if (typeof window !== 'undefined')
  window.addEventListener('popstate', () => {
    wrote = null;
    const query = carrying;
    carrying = null;
    if (query !== null && query !== window.location.search) goToQuery(query.slice(1));
    const waiting = afterBack;
    afterBack = null;
    // After every other listener, so the page has drawn the entry it went back to.
    if (waiting) setTimeout(() => waiting.forEach((then) => then()));
  });

/** Back to the entry under this one, for a press that closes what Back would. */
export function goBack() {
  afterBack ??= [];
  window.history.back();
}

/** Runs `then` once the page has followed a Back it asked for (`goBack`), or now when none is on its way. */
export function whenSettled(then: () => void) {
  if (afterBack) afterBack.push(then);
  else then();
}

/**
 * Go to `query` on this path, through the History API, which Next.js follows (`useSearchParams`) without asking the
 * server for anything. With `push` it adds a history entry, so Back undoes it, marked with `push.state`, or with
 * `push.replace` takes the current one's place with those marks; otherwise it rewrites the current one and keeps its marks.
 */
export function goToQuery(query: string, push?: { state: Marks | null; replace?: boolean }, path = window.location.pathname) {
  const to = path + (query ? `?${query}` : '');
  // Only this page's own marks: Next.js adds its own to whatever it is given, and does not follow a write that already carries them.
  // A layer's entry rewritten for another path is that path's now, and closing the layer leaves it; a query written
  // to it is carried down as the layer closes (`leaveLayer`).
  const { panel, layer, search } = (window.history.state ?? {}) as Marks;
  const here = path === window.location.pathname;
  const kept = { ...(panel ? { panel } : {}), ...(layer && here ? { layer } : {}), ...(search && here ? { search } : {}) };
  const take = push !== undefined && ((layer !== undefined && handed.delete(layer)) || push.replace === true);
  wrote = { path, query };
  try {
    if (push && !take) window.history.pushState(push.state, '', to);
    else window.history.replaceState(take ? push.state : Object.keys(kept).length ? kept : null, '', to);
  } catch {
    // The address is behind; the page is not.
  }
  changed();
}

/** Set or, with `''`, remove values in the address's query; `push` as for `goToQuery`. */
export function setParams(changes: Record<string, string>, push?: { state: Marks }) {
  const query = new URLSearchParams(current());
  for (const [name, value] of Object.entries(changes)) {
    if (value === '') query.delete(name);
    else query.set(name, value);
  }
  goToQuery(query.toString(), push);
}

/**
 * The item a list has open, held in the path after the list's own (`/rules/<id>`), so it can be linked to; `''` for
 * none. Opening one over the list adds a history entry, so Back closes it, as it closes Settings; opening another
 * rewrites the address in place, with `changes` to its query, and closing goes back to the list's entry. The server
 * draws the list once for every item (next.config.js), so the path is read only once the page has started.
 */
export function useOpened(list: 'rules' | 'labels'): [string, (id: string, changes?: Record<string, string>) => void] {
  const path = usePathname();
  const [, at, id] = (useStarted() ? path : '').split('/');
  return [at === list && id ? decodeURIComponent(id) : '', (next, changes = {}) => openIn(list, next, changes)];
}

/** `/<list>/<id>` (or the list alone), keeping the query but for `changes` (`useOpened`). */
function openIn(list: string, id: string, changes: Record<string, string>) {
  const query = new URLSearchParams(current());
  for (const [name, value] of Object.entries(changes)) {
    if (value === '') query.delete(name);
    else query.set(name, value);
  }
  const opened = !!window.location.pathname.split('/')[2];
  // Its own entry, which Back closes. One reached by a link (`/rules/<id>`) has none under it, so it closes in place.
  if (!id && opened && panelEntry()) return goBack();
  goToQuery(query.toString(), id && !opened ? { state: { panel: true } } : undefined, id ? `/${list}/${encodeURIComponent(id)}` : `/${list}`);
}

/** A rule's own address, its panel over the Rules list; `apply` opens what applying it to the inbox would do. */
export const rulePath = (id: string, apply = false) => `/rules/${encodeURIComponent(id)}${apply ? '?apply=1' : ''}`;

/** Opens a rule at its address from anywhere: in place on the Rules list, else by going there, so Back returns. */
export function useOpenRule(): (id: string, apply?: boolean) => void {
  const go = useGo();
  return (id, apply = false) => {
    if (window.location.pathname.split('/')[1] === 'rules') openIn('rules', id, { apply: apply ? '1' : '' });
    else go(rulePath(id, apply));
  };
}

/** One value in the address's query now, for code that runs after a press, outside rendering. */
export const paramNow = (name: string) => new URLSearchParams(current()).get(name) ?? '';

/**
 * While `open`, a history entry of its own for a layer over the page (a dialog, the phone's menu), so Back (Android's,
 * the browser's) closes it, through `close`, instead of leaving the page. Closed any other way its entry is taken off
 * again, unless a press handed it on (`handOver`).
 */
export function useBackCloses(open: boolean, close: () => void) {
  const latest = useRef(close);
  useEffect(() => {
    latest.current = close;
  });
  useEffect(() => {
    if (!open) return;
    // A layer that opens as another closes, in the same draw (a dialog's next step, or the same one drawn again by
    // React's StrictMode), takes over its entry: going back and adding another would race, and Back could take the new one.
    const id = releasing !== null && layerOn() === releasing ? releasing : `layer-${++layers}`;
    releasing = null;
    if (layerOn() !== id) window.history.pushState({ ...window.history.state, layer: id }, '', window.location.href);
    let popped = false;
    const back = () => {
      if (layerOn() === id) return;
      popped = true;
      latest.current();
    };
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('popstate', back);
      if (popped) return;
      releasing = id;
      queueMicrotask(() => {
        if (releasing !== id) return;
        releasing = null;
        if (layerOn() === id && !handed.delete(id)) leaveLayer();
      });
    };
  }, [open]);
}

/**
 * Takes a layer's entry off by going back to the one under it, which then gets whatever was written to the layer's
 * meanwhile (a press that closed it and opened something in the address): going back alone would undo that.
 */
function leaveLayer() {
  carrying = window.location.search;
  goBack();
}

/**
 * A press in a layer that goes somewhere as the layer closes (a section in the menu, Settings): where it goes takes the
 * layer's entry, so Back from there returns to the page under the layer, not to a copy of it.
 */
export function handOver() {
  const layer = layerOn();
  if (layer) handed.add(layer);
}

/**
 * Go to another screen: without loading the page, unless Mild was updated since it was loaded (`isStale`). From a
 * layer's entry it replaces it: the screen goes with the layer.
 */
export function useGo(): (href: string) => void {
  const router = useRouter();
  return (href) => {
    const layer = layerOn();
    if (layer) handed.add(layer);
    if (isStale()) window.location[layer ? 'replace' : 'assign'](href);
    else router[layer ? 'replace' : 'push'](href);
  };
}

/** Whether the entry the page is on was added by opening a panel, so Back closes it. */
export const panelEntry = () => ((window.history.state ?? {}) as Marks).panel === true;

/**
 * One value kept in the address's query (`?q=invoice`), so a narrowed view can be bookmarked and
 * survives a reload. `''` is "not set". Given `options`, the `[value, label]` pairs of the control it
 * feeds, anything else in the address counts as not set. Read as it is written, so a field that writes
 * it keeps up with typing.
 */
export function useParam<T extends string = string>(name: string, options?: readonly (readonly [T, string])[]): [T, (value: T) => void] {
  // The server draws each page once for everyone, with nothing in its query.
  const query = useSyncExternalStore(subscribe, current, () => '');
  const raw = new URLSearchParams(query).get(name) ?? '';
  const value = !options || options.some(([key]) => key === raw) ? (raw as T) : ('' as T);
  return [value, (next) => setParams({ [name]: next })];
}

const searchEntry = () => (window.history.state as Marks | null)?.search === true;
export const useSearchEntry = () => useSyncExternalStore(subscribe, searchEntry, () => false);

/** On a phone the search has its own entry even before the first word. Back restores the filters as they were. */
export function beginSearch() {
  if (!searchEntry()) goToQuery(current(), { state: { search: true } });
}

/** The list follows the address. Typing writes it after `delay`, Enter at once. Only the first search pushes an entry. */
export function useSearch(delay = 0, also: Record<string, string> = {}): [string, (typed: string) => void, () => void] {
  const [q] = useParam('q');
  const query = useSyncExternalStore(subscribe, current, () => '');
  // What was typed, over the address as it was then: any move of the address since (Back, a section, Ask) drops it.
  const [typed, setTyped] = useState<{ text: string; over: string } | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => {
    if (!delay) return;
    // The entry before a phone search may have the very same query.
    const cancel = () => {
      clearTimeout(timer.current);
      setTyped(null);
    };
    window.addEventListener('popstate', cancel);
    return () => {
      clearTimeout(timer.current);
      window.removeEventListener('popstate', cancel);
    };
  }, [delay]);
  const value = typed !== null && typed.over === query ? typed.text : q;
  const submit = () => {
    clearTimeout(timer.current);
    setTyped(null);
    if (value.trim() !== paramNow('q')) searchFor(value.trim(), also);
  };
  if (delay === 0) return [q, (text) => searchFor(text, also), submit];
  return [
    value,
    (text) => {
      clearTimeout(timer.current);
      // Emptied, it is left at once.
      if (text.trim() === '') {
        searchFor('', also);
        setTyped(null);
        return;
      }
      const over = current();
      setTyped({ text, over });
      timer.current = setTimeout(() => {
        const trimmed = text.trim();
        if (current() !== over || trimmed === paramNow('q')) return;
        searchFor(trimmed, also);
        setTyped({ text, over: current() });
      }, delay);
    },
    submit,
  ];
}

function searchFor(text: string, also: Record<string, string>) {
  const { layer, search } = (window.history.state ?? {}) as Marks;
  const begins = text.trim() !== '' && paramNow('q') === '' && !layer && !search;
  setParams({ q: text, ...also }, begins ? { state: { search: true } } : undefined);
}

/** The path and query the page is on, for a sign-in to come back to: `/` on the server, which draws no query. */
export function useHere(): string {
  const path = usePathname();
  const query = useSyncExternalStore(subscribe, current, () => '');
  return path + (query ? `?${query}` : '');
}

/**
 * Where the page starts, once: Next.js moves the address bar only after it has drawn a screen gone to by a link, so the
 * query is read again then, and whatever was opened over the last screen (`?message=`) is gone with it.
 */
export function useQueryFollowsScreens() {
  const path = usePathname();
  useEffect(() => {
    if (wrote?.path !== path) wrote = null;
    changed();
  }, [path]);
}
