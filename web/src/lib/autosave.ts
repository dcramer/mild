import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { From } from './answering.ts';
import { ofWhat } from './answering.ts';
import { api } from './api/endpoints.ts';
import { keys } from './api/keys.ts';
import { type Draft, type Writing, addressedFor, draftId, keepDraft, keptDraft } from './compose.ts';

/** A pause in writing long enough to save the draft to Mild, which gives it to Gmail only once the writing has stopped. */
const SAVE_PAUSE_MS = 1500;

/** The drafts read again, after a change to one: only they, since a draft is saved each time the writing pauses. */
export const reloadDrafts = (client: QueryClient) => client.invalidateQueries({ queryKey: [keys.drafts] });

/** A draft gone from Mild (sent, or discarded), taken from the drafts read at once, so nothing opens on it before they are read again. */
export const dropDraft = (client: QueryClient, id: string) =>
  client.setQueriesData<{ drafts: readonly { id: string }[] }>(
    { queryKey: [keys.drafts] },
    (was) => was && { ...was, drafts: was.drafts.filter((d) => d.id !== id) },
  );

/**
 * The draft the composer holds for `what`, kept in this browser as it changes (`change`) and saved to Mild once the
 * writing pauses and as the composer closes, never once it is `finished` (sent or discarded). `saved` is Mild's copy,
 * taken when newer; `forget` takes it from Mild and Gmail's Drafts, and `held` says whether Mild may have one.
 */
export function useAutosave(
  who: string,
  what: Writing,
  saved: { draft: Draft; sendAt: number | null; sendError: string | null } | null,
  start: Draft,
  choices: readonly From[],
  empty: (draft: Draft) => boolean,
) {
  const client = useQueryClient();
  const [draft, setDraft] = useState(() => {
    const kept = keptDraft(who, what, saved?.draft ?? null) ?? start;
    // One scheduled stays as it will go: a change would cancel it.
    if (saved?.sendAt && kept === saved.draft) return kept;
    const addressed = addressedFor(what, kept, start);
    return addressed === kept ? kept : { ...addressed, at: kept.at + 1 };
  });
  // Mild's copy, come since it opened: the newer is kept, as it was as it opened.
  const [offered, setOffered] = useState(saved?.draft.at ?? 0);
  if (saved && saved.draft.at !== offered) {
    setOffered(saved.draft.at);
    // Not newer for being readdressed: two devices with it open as different kinds would save over each other in turn.
    if (saved.draft.at > draft.at) setDraft(saved.sendAt ? saved.draft : addressedFor(what, saved.draft, start));
  }
  // Said over the draft until it changes, which makes it a draft again, as in Gmail.
  const scheduled = saved !== null && draft.at <= saved.draft.at ? saved : null;
  // Saved to Mild once the writing pauses, and as the composer closes; never once it is sent or discarded.
  const saving = useRef<{ timer: ReturnType<typeof setTimeout> | null; latest: Draft | null; done: boolean; stored: boolean }>({
    timer: null,
    latest: null,
    done: false,
    stored: false,
  });
  const held = () => saved !== null || saving.current.stored;
  const forget = () => {
    saving.current.stored = false;
    dropDraft(client, draftId(what));
    const reload = () => reloadDrafts(client);
    void api.removeDraft(draftId(what)).then(reload, reload);
  };
  const save = () => {
    const { latest, done } = saving.current;
    if (saving.current.timer) clearTimeout(saving.current.timer);
    saving.current.timer = null;
    saving.current.latest = null;
    if (!latest || done) return;
    if (empty(latest)) {
      if (held()) forget();
      return;
    }
    saving.current.stored = true;
    const account = choices.find((c) => c.address === latest.from) ?? choices[0];
    void api
      .saveDraft({
        id: draftId(what),
        accountId: account.accountId,
        writing: { ...latest, of: ofWhat(what) },
      })
      .then(
        () => reloadDrafts(client),
        () => {},
      );
  };
  const flush = useRef(save);
  useLayoutEffect(() => {
    flush.current = save;
  });
  useEffect(() => () => flush.current(), []);
  const finished = () => {
    if (saving.current.timer) clearTimeout(saving.current.timer);
    saving.current = { ...saving.current, timer: null, latest: null, done: true };
  };
  const latestDraft = useRef(draft);
  useLayoutEffect(() => {
    latestDraft.current = draft;
  }, [draft]);
  const change = (next: Partial<Draft> | ((was: Draft) => Partial<Draft>)) => {
    const was = latestDraft.current;
    const asked = typeof next === 'function' ? next(was) : next;
    // An earlier attempt may already have gone. Only a retry keeps its Message-ID.
    const changed = { ...was, ...('id' in asked ? {} : { id: null }), ...asked, at: Math.max(Date.now(), was.at + 1) };
    latestDraft.current = changed;
    keepDraft(who, what, empty(changed) ? null : changed);
    setDraft(changed);
  };
  // Saving an unchanged copy would cancel a scheduled send.
  useEffect(() => {
    if (saving.current.timer) clearTimeout(saving.current.timer);
    saving.current.latest = null;
    if (draft.at <= offered || saving.current.done) return;
    saving.current.latest = draft;
    saving.current.timer = setTimeout(() => flush.current(), SAVE_PAUSE_MS);
  }, [draft, offered]);
  return { draft, change, scheduled, finished, forget, held };
}
