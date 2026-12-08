import {
  type AuthenticationResponseJSON,
  type RegistrationResponseJSON,
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { Refusal } from '../refusal.ts';
import { keepSecurityKey, securityKeys } from '../store/security-keys.ts';
import type { Context } from './api/route.ts';

/** How long the browser has to answer a challenge. */
const CHALLENGE_MS = 5 * 60_000;

/** A Google sign-in made just now to add the first key, which a session cookie alone cannot make: kept this long. */
export const GOOGLE_FOR_KEY_MS = 10 * 60_000;
export const googleForKey = (person: number) => `keygoogle:${person}`;

const challengeKey = (purpose: 'check' | 'add', person: number) => `keychallenge:${purpose}:${person}`;

/** Who is asking and where: a key is bound to the address it was added at, so it is only offered there. */
function where(ctx: Context) {
  if (!ctx.person || !ctx.ephemeral) throw new Refusal('Security keys need Google sign-in.');
  // WebAuthn takes a domain, never an address by number.
  if (!/[a-z]/i.test(ctx.host) || ctx.host.includes(':')) throw new Refusal(`Security keys don't work at ${ctx.host}. Open Mild at localhost or its name.`);
  return { person: ctx.person.id, ephemeral: ctx.ephemeral, rpID: ctx.host, origin: ctx.origin };
}

/** What the browser asks one of the person's keys at this address to sign. */
export async function startKeyCheck(ctx: Context) {
  const { person, ephemeral, rpID } = where(ctx);
  const keys = (await securityKeys(ctx.db)).filter((key) => key.rpId === rpID);
  if (keys.length === 0) throw new Refusal(`None of your security keys was added at ${rpID}.`);
  const options = await generateAuthenticationOptions({
    rpID,
    allowCredentials: keys.map((key) => ({ id: key.id, transports: key.transports })),
    userVerification: 'preferred',
    timeout: CHALLENGE_MS,
  });
  await ephemeral.set(challengeKey('check', person), options.challenge, CHALLENGE_MS);
  return options;
}

/** Whether the browser's answer was signed by one of the person's keys, for the challenge just given. Each challenge is answered once. */
export async function finishKeyCheck(ctx: Context, response: AuthenticationResponseJSON): Promise<boolean> {
  const { person, ephemeral, rpID, origin } = where(ctx);
  const challenge = await ephemeral.take<string>(challengeKey('check', person));
  const key = (await securityKeys(ctx.db)).find((k) => k.id === response.id && k.rpId === rpID);
  if (!challenge || !key) return false;
  const result = await verifyAuthenticationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    credential: { id: key.id, publicKey: Buffer.from(key.publicKey, 'base64url'), counter: key.counter, transports: key.transports },
    requireUserVerification: false,
  }).catch(() => ({ verified: false as const, authenticationInfo: null }));
  if (!result.verified) return false;
  await keepSecurityKey(ctx.db, { ...key, counter: result.authenticationInfo.newCounter, used: ctx.now() });
  return true;
}

/** What the browser asks a new key to make, at this address. */
export async function startKeyAdd(ctx: Context) {
  const { person, ephemeral, rpID } = where(ctx);
  const options = await generateRegistrationOptions({
    rpName: 'Mild',
    rpID,
    userName: ctx.signedInAs ?? String(person),
    userID: new TextEncoder().encode(`mild-person-${person}`),
    attestationType: 'none',
    excludeCredentials: (await securityKeys(ctx.db)).filter((key) => key.rpId === rpID).map((key) => ({ id: key.id, transports: key.transports })),
    authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
    timeout: CHALLENGE_MS,
  });
  await ephemeral.set(challengeKey('add', person), options.challenge, CHALLENGE_MS);
  return options;
}

/** Keep the key the browser made, if it answered the challenge just given. */
export async function finishKeyAdd(ctx: Context, response: RegistrationResponseJSON): Promise<boolean> {
  const { person, ephemeral, rpID, origin } = where(ctx);
  const challenge = await ephemeral.take<string>(challengeKey('add', person));
  if (!challenge) return false;
  const result = await verifyRegistrationResponse({
    response,
    expectedChallenge: challenge,
    expectedOrigin: origin,
    expectedRPID: rpID,
    requireUserVerification: false,
  }).catch(() => ({ verified: false as const }));
  if (!result.verified) return false;
  const { credential } = result.registrationInfo;
  const now = ctx.now();
  await keepSecurityKey(ctx.db, {
    id: credential.id,
    publicKey: Buffer.from(credential.publicKey).toString('base64url'),
    counter: credential.counter,
    transports: credential.transports ?? [],
    rpId: rpID,
    added: now,
    used: now,
  });
  await ephemeral.take(googleForKey(person));
  return true;
}
