import { api } from './api/endpoints.ts';
import { Refused } from './api/client.ts';

/** Whether this browser can use a security key at all. */
export const keysWork = () =>
  typeof window !== 'undefined' && 'PublicKeyCredential' in window && typeof PublicKeyCredential.parseRequestOptionsFromJSON === 'function';

/** The browser's prompt was closed or timed out: nothing to say, the person chose not to. */
const dismissed = (error: unknown) => error instanceof DOMException && (error.name === 'NotAllowedError' || error.name === 'AbortError');

const answered = (credential: Credential | null) => {
  if (!(credential instanceof PublicKeyCredential)) throw new Error('The browser gave no key.');
  return credential.toJSON();
};

/** Prove to Mild that the person holds one of their keys: the day's check, or one just before a change that needs it. False if they closed the prompt. */
export async function checkKey(signal?: AbortSignal): Promise<boolean> {
  const { options } = await api.startKeyCheck();
  try {
    const credential = await navigator.credentials.get({
      publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options as never),
      ...(signal ? { signal } : {}),
    });
    await api.checkKey(answered(credential));
    return true;
  } catch (error) {
    if (dismissed(error)) return false;
    throw error;
  }
}

/** Add a key: the browser makes one, and Mild keeps its public half. False if they closed the prompt. */
export async function addKey(): Promise<boolean> {
  const { options } = await api.startKeyAdd();
  try {
    const credential = await navigator.credentials.create({ publicKey: PublicKeyCredential.parseCreationOptionsFromJSON(options as never) });
    await api.addKey(answered(credential));
    return true;
  } catch (error) {
    if (dismissed(error)) return false;
    throw error;
  }
}

/**
 * A key asked for before a change, shown in Mild while the browser (or a password manager) asks, since its prompt
 * alone doesn't say what the key is for. `what` names the change: "Adding a rule that forwards mail".
 */
type KeyAsk = { what: string; state: 'waiting' | 'failed' | 'cancelled'; error: string; retry: () => void; cancel: () => void };

let asking: KeyAsk | null = null;
const listeners = new Set<() => void>();
const show = (next: KeyAsk | null) => {
  asking = next;
  for (const listener of listeners) listener();
};
export const subscribeKeyAsk = (listener: () => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};
export const keyAsk = () => asking;

/** They cancelled the ask: nothing failed, so nothing is said. */
export class KeyCancelled extends Error {}

/** Ask for the key for `what` until it is used or they cancel, which rejects. */
function askForKey(what: string): Promise<void> {
  return new Promise((resolve, reject) => {
    let stop = new AbortController();
    const done = () => asking?.what === what && asking.retry === attempt;
    const at = (state: KeyAsk['state'], error = '') => show({ what, state, error, retry: attempt, cancel });
    const cancel = () => {
      stop.abort();
      show(null);
      reject(new KeyCancelled('This needs your security key.'));
    };
    function attempt() {
      stop = new AbortController();
      const { signal } = stop;
      at('waiting');
      checkKey(signal).then(
        (checked) => {
          if (signal.aborted || !done()) return;
          if (!checked) return at('cancelled');
          show(null);
          resolve();
        },
        (failure: unknown) => {
          if (!signal.aborted && done()) at('failed', failure instanceof Error ? failure.message : String(failure));
        },
      );
    }
    attempt();
  });
}

/** `work`, and if Mild wants the key just before it, the key (asked for `what`) and then `work` again. */
export async function withKey<T>(work: () => Promise<T>, what: string): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof Refused) || error.key !== 'fresh') throw error;
    await askForKey(what);
    return await work();
  }
}
