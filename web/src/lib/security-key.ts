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
export async function checkKey(): Promise<boolean> {
  const { options } = await api.startKeyCheck();
  try {
    const credential = await navigator.credentials.get({ publicKey: PublicKeyCredential.parseRequestOptionsFromJSON(options as never) });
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

/** `work`, and if Mild wants the key just before it, the key and then `work` again. */
export async function withKey<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (error) {
    if (!(error instanceof Refused) || error.key !== 'fresh') throw error;
    if (!(await checkKey())) throw new Error('This needs your security key.', { cause: error });
    return await work();
  }
}
