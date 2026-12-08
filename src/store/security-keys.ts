import { credentials } from './credentials.ts';
import type { Sql } from './sql.ts';

/**
 * A security key (a passkey or a hardware key) a person added: its public key, which proves nothing to anyone else but is
 * kept with their sign-ins all the same, so one row moved to another person does not open. A key is bound to the address
 * it was added at (`rpId`), as WebAuthn binds it.
 */
export interface SecurityKey {
  id: string;
  /** Base64url. */
  publicKey: string;
  counter: number;
  transports: string[];
  rpId: string;
  added: number;
  used: number | null;
}

export async function securityKeys(db: Sql): Promise<SecurityKey[]> {
  const kept = await credentials(db, 'key');
  const keys: SecurityKey[] = [];
  for (const id of await kept.keys()) {
    const text = await kept.read(id);
    if (text) keys.push({ ...(JSON.parse(text) as Omit<SecurityKey, 'id'>), id });
  }
  return keys.toSorted((a, b) => a.added - b.added);
}

export const hasSecurityKey = async (db: Sql) => (await (await credentials(db, 'key')).keys()).length > 0;

/** Whether one of their keys works at this address: a key is bound to the name it was added at. */
export const hasSecurityKeyAt = async (db: Sql, host: string) => (await securityKeys(db)).some((key) => key.rpId === host);

export async function keepSecurityKey(db: Sql, { id, ...key }: SecurityKey): Promise<void> {
  await (await credentials(db, 'key')).write(id, JSON.stringify(key));
}

export async function removeSecurityKey(db: Sql, id: string): Promise<boolean> {
  const kept = await credentials(db, 'key');
  if ((await kept.read(id)) === null) return false;
  await kept.remove(id);
  return true;
}
