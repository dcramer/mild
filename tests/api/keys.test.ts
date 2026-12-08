import { describe, expect, it, vi } from 'vitest';
import type { Browser } from '../fixtures.ts';
import { DAY, MINUTE } from '../helpers.ts';
import { keepSecurityKey } from '../../src/store/security-keys.ts';
import { softKey } from '../security-key.ts';
import { AT, ME, OTHER, theApp } from './app.ts';
import { everyRouteAnswered } from './areas.ts';

const { settled, start } = theApp();
const ORIGIN = 'http://localhost:3000';

const options = (reply: { body: Record<string, unknown> }) => reply.body['options'] as Record<string, unknown>;

/** Signed in, with Google again just now, then a first key added. */
async function withKey() {
  const app = await settled();
  const key = softKey(ORIGIN);
  await app.me.signIn(ME, { forKey: true });
  const asked = await app.me.call('POST', '/api/keys/add/start', {});
  expect(asked.status).toBe(200);
  expect((await app.me.call('POST', '/api/keys/add', { response: key.create(options(asked)) })).status).toBe(200);
  return { ...app, key };
}

const check = async (b: Browser, key: ReturnType<typeof softKey>) => {
  const asked = await b.call('POST', '/api/keys/check/start', {});
  expect(asked.status).toBe(200);
  return await b.call('POST', '/api/keys/check', { response: key.get(options(asked)) });
};

describe('a first security key', () => {
  it('is added only straight after signing in with Google again, which a session alone cannot do', async () => {
    const { me } = await settled();
    expect((await me.call('GET', '/api/keys')).body).toEqual({ keys: [], mayAddFirst: false });
    expect(await me.call('POST', '/api/keys/add/start', {})).toMatchObject({ status: 409, body: { error: 'Sign in with Google again, then add the key.' } });

    const back = await me.signIn(ME, { forKey: true });
    expect(back.location).toBe('/?settings=1&key=add');
    expect((await me.call('GET', '/api/keys')).body).toMatchObject({ mayAddFirst: true });
    const key = softKey(ORIGIN);
    const asked = await me.call('POST', '/api/keys/add/start', {});
    expect((await me.call('POST', '/api/keys/add', { response: key.create(options(asked)) })).status).toBe(200);

    expect((await me.call('GET', '/api/keys')).body).toEqual({
      keys: [{ id: key.id, added: expect.any(Number), used: expect.any(Number), address: 'localhost', here: true }],
      mayAddFirst: false,
    });
    expect((await me.call('GET', '/api/session')).body).toMatchObject({ keys: true, keyUntil: expect.any(Number) });
  });

  it('is not made by an answer for another address or a challenge already used', async () => {
    const { me } = await settled();
    await me.signIn(ME, { forKey: true });
    const key = softKey(ORIGIN);
    const asked = await me.call('POST', '/api/keys/add/start', {});
    expect((await me.call('POST', '/api/keys/add', { response: key.create(options(asked), 'https://elsewhere.example.com') })).status).toBe(409);
    // The challenge went with the failed answer.
    expect((await me.call('POST', '/api/keys/add', { response: key.create(options(asked)) })).status).toBe(409);
    expect((await me.call('GET', '/api/session')).body).toMatchObject({ keys: false, keyUntil: null });
  });

  it('is added only by a Google sign-in as one of the person’s own mailboxes', async () => {
    const { sift, me } = await settled();
    await sift.signedIn(OTHER);
    await expect(me.signIn(OTHER, { forKey: true })).rejects.toThrow(/one%20of%20your%20own%20mailboxes/);
    expect((await me.call('GET', '/api/keys')).body).toMatchObject({ mayAddFirst: false });
  });
});

describe('with a security key', () => {
  it('asks for it once a day: until then the API answers only the check, the session and signing out', async () => {
    const { me, key } = await withKey();
    expect((await me.call('GET', '/api/manage')).status).toBe(200);

    vi.setSystemTime(AT + DAY + MINUTE);
    expect(await me.call('GET', '/api/manage')).toMatchObject({ status: 403, body: { key: 'day' } });
    expect((await me.call('POST', '/api/active', { active: true })).status).toBe(403);
    expect((await me.call('GET', '/api/device')).status).toBe(403);
    expect((await me.call('GET', '/api/session')).body).toMatchObject({ email: ME, keys: true, keyUntil: null });

    expect((await check(me, key)).status).toBe(200);
    expect((await me.call('GET', '/api/manage')).status).toBe(200);
    expect((await me.call('GET', '/api/session')).body['keyUntil']).toBeGreaterThan(AT + 2 * DAY);
  });

  it('is asked for in every browser: a session alone, without the check, reads nothing', async () => {
    const { sift, me } = await withKey();
    const elsewhere = sift.browser();
    await elsewhere.signIn(ME);
    expect((await me.call('GET', '/api/manage')).status).toBe(200);
    expect(await elsewhere.call('GET', '/api/manage')).toMatchObject({ status: 403, body: { key: 'day' } });
  });

  it('is asked for again just before removing a key, or adding another', async () => {
    const { me, key } = await withKey();
    vi.setSystemTime(AT + 10 * MINUTE);
    expect(await me.call('POST', '/api/keys/remove', { id: key.id })).toMatchObject({ status: 403, body: { key: 'fresh' } });
    expect(await me.call('POST', '/api/keys/add/start', {})).toMatchObject({ status: 403, body: { key: 'fresh' } });

    expect((await check(me, key)).status).toBe(200);
    const second = softKey(ORIGIN);
    const asked = await me.call('POST', '/api/keys/add/start', {});
    expect((await me.call('POST', '/api/keys/add', { response: second.create(options(asked)) })).status).toBe(200);
    expect((await me.call('POST', '/api/keys/remove', { id: key.id })).status).toBe(200);
    expect(((await me.call('GET', '/api/keys')).body['keys'] as { id: string }[]).map((k) => k.id)).toEqual([second.id]);
  });

  it('is not checked by another key, nor by an answer to a challenge already used', async () => {
    const { me, key } = await withKey();
    vi.setSystemTime(AT + DAY + MINUTE);
    expect((await check(me, softKey(ORIGIN))).status).toBe(409);
    const asked = await me.call('POST', '/api/keys/check/start', {});
    const answer = key.get(options(asked));
    expect((await me.call('POST', '/api/keys/check', { response: answer })).status).toBe(200);
    expect((await me.call('POST', '/api/keys/check', { response: answer })).status).toBe(409);
  });

  it('added only at another address, is added again here as a first one is', async () => {
    const sift = await start();
    const me = await sift.settled(ME);
    await keepSecurityKey(await sift.db(ME), { id: 'elsewhere', publicKey: 'AA', counter: 0, transports: [], rpId: 'mild.example.com', added: AT, used: null });
    expect((await me.call('GET', '/api/session')).body).toMatchObject({ keys: true, keyHere: false, keyUntil: null });
    expect(await me.call('GET', '/api/manage')).toMatchObject({ status: 403, body: { key: 'day' } });
    expect(await me.call('POST', '/api/keys/add/start', {})).toMatchObject({ status: 409, body: { error: 'Sign in with Google again, then add the key.' } });

    await me.signIn(ME, { forKey: true });
    const key = softKey(ORIGIN);
    const asked = await me.call('POST', '/api/keys/add/start', {});
    expect((await me.call('POST', '/api/keys/add', { response: key.create(options(asked)) })).status).toBe(200);
    expect((await me.call('GET', '/api/session')).body).toMatchObject({ keyHere: true, keyUntil: expect.any(Number) });
    expect((await me.call('GET', '/api/manage')).status).toBe(200);
  });

  it('once the last is removed, nothing is asked for', async () => {
    const { me, key } = await withKey();
    expect((await me.call('POST', '/api/keys/remove', { id: key.id })).status).toBe(200);
    vi.setSystemTime(AT + 2 * DAY);
    expect((await me.call('GET', '/api/manage')).status).toBe(200);
  });
});

describe('on the internet, where Mild requires a key', () => {
  it('lets someone without one only add one, straight after signing in with Google, and never remove the last', async () => {
    const me = await (await start({ requireKey: true })).settled(ME);
    expect((await me.call('GET', '/api/session')).body).toMatchObject({ keys: false, keyMissing: true });
    expect(await me.call('GET', '/api/manage')).toMatchObject({ status: 403, body: { key: 'add' } });
    expect(await me.call('POST', '/api/rules', { match: { from: ['a@example.com'] }, disposition: 'archive' })).toMatchObject({
      status: 403,
      body: { key: 'add' },
    });

    expect((await me.call('GET', '/api/keys')).body).toMatchObject({ mayAddFirst: true });
    const key = softKey(ORIGIN);
    const asked = await me.call('POST', '/api/keys/add/start', {});
    expect((await me.call('POST', '/api/keys/add', { response: key.create(options(asked)) })).status).toBe(200);
    expect((await me.call('GET', '/api/session')).body).toMatchObject({ keys: true, keyMissing: false });
    expect((await me.call('GET', '/api/manage')).status).toBe(200);
    expect(await me.call('POST', '/api/keys/remove', { id: key.id })).toMatchObject({
      status: 409,
      body: { error: 'This Mild needs a security key. Add another before removing this one.' },
    });
  });

  it('asks for Google again once the sign-in is more than a few minutes old', async () => {
    const me = await (await start({ requireKey: true })).settled(ME);
    vi.setSystemTime(AT + 11 * MINUTE);
    expect((await me.call('GET', '/api/keys')).body).toMatchObject({ mayAddFirst: false });
    expect((await me.call('POST', '/api/keys/add/start', {})).status).toBe(409);
  });

  it('is not required on a machine of its own', async () => {
    const { me } = await settled();
    expect((await me.call('GET', '/api/session')).body).toMatchObject({ keys: false, keyMissing: false });
    expect((await me.call('GET', '/api/manage')).status).toBe(200);
  });
});

everyRouteAnswered('keys');
