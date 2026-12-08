import { describe, expect, it, vi } from 'vitest';
import type { ListedDecision, RuleSummary } from '../../src/dashboard/types.ts';
import type { Browser } from '../fixtures.ts';
import { MINUTE } from '../helpers.ts';
import { softKey } from '../security-key.ts';
import { AT, ME, theApp } from './app.ts';

const { withInbox } = theApp();
const SHOP = 'shop@example.com';
const EXPENSES = 'receipts@expenses.example.net';
const PASSED = { 'Authentication-Results': 'mx.google.com; dmarc=pass' };
const FORWARD = { match: { from: [SHOP] }, disposition: 'archive', forward: EXPENSES };

const options = (reply: { body: Record<string, unknown> }) => reply.body['options'] as Record<string, unknown>;

async function addKey(me: Browser) {
  const key = softKey('http://localhost:3000');
  await me.signIn(ME, { forKey: true });
  const asked = await me.call('POST', '/api/keys/add/start', {});
  expect((await me.call('POST', '/api/keys/add', { response: key.create(options(asked)) })).status).toBe(200);
  return key;
}

/** Inbox on, Mild on and let send, with a security key just checked. */
async function ready() {
  const app = await withInbox();
  expect((await app.me.call('POST', '/api/active', { active: true })).status).toBe(200);
  const key = await addKey(app.me);
  await app.me.signIn(ME, { send: true });
  return { ...app, key };
}

/** The text of every part of a raw message, decoded. */
const partsOf = (raw: string) =>
  [...raw.matchAll(/Content-Transfer-Encoding: base64\r\n\r\n([A-Za-z0-9+/=\r\n]+)/g)].map((m) =>
    Buffer.from(m[1]!.replaceAll('\r\n', ''), 'base64').toString(),
  );

const activity = async (me: Browser) => (await me.call('GET', '/api/decisions?days=7')).body['rows'] as ListedDecision[];

describe('a rule that forwards', () => {
  it('sends new mail it decides to the address it names, with its text and HTML, archives it, and says so in Activity', async () => {
    const { box, me, arrives } = await ready();
    expect((await me.call('POST', '/api/rules', FORWARD)).status).toBe(200);
    expect((await me.call('GET', '/api/rules')).body['rules']).toContainEqual(expect.objectContaining<Partial<RuleSummary>>({ forward: EXPENSES as never }));

    const id = box.deliver({ from: `Shop <${SHOP}>`, subject: 'Your receipt', text: 'Total $12', html: '<p>Total <b>$12</b></p>', headers: PASSED });
    await arrives();
    const [sent] = box.sent();
    expect(sent!.header('to')).toBe(EXPENSES);
    expect(sent!.header('from')).toBe(ME);
    expect(sent!.header('subject')).toBe('Fwd: Your receipt');
    const parts = partsOf(sent!.raw);
    expect(parts[0]).toContain('From: Shop <shop@example.com>');
    expect(parts[0]).toContain('Total $12');
    expect(parts[1]).toContain('<p>Total <b>$12</b></p>');
    expect(box.labelsOf(id)).not.toContain('INBOX');
    expect((await activity(me)).find((d) => d.subject === ('Your receipt' as never))).toMatchObject({ forwarded: { to: EXPENSES, status: 'done' } });

    // A pass run again sends nothing twice.
    await arrives();
    expect(box.sent()).toHaveLength(1);
  });

  it('forwards nothing that did not pass DMARC, and says why in Activity', async () => {
    const { box, me, arrives } = await ready();
    await me.call('POST', '/api/rules', FORWARD);
    box.deliver({ from: `Shop <${SHOP}>`, subject: 'Your receipt', headers: { 'Authentication-Results': 'mx.google.com; dmarc=fail' } });
    await arrives();
    expect(box.sent()).toEqual([]);
    expect((await activity(me))[0]).toMatchObject({ forwarded: { to: EXPENSES, status: 'failed' } });
  });

  it('forwards nothing while Mild is off', async () => {
    const { box, me, arrives } = await ready();
    await me.call('POST', '/api/rules', FORWARD);
    await me.call('POST', '/api/active', { active: false });
    box.deliver({ from: `Shop <${SHOP}>`, subject: 'Your receipt', headers: PASSED });
    await arrives();
    expect(box.sent()).toEqual([]);
  });

  it('is made only by someone with a security key, checked just now', async () => {
    const app = await withInbox();
    expect(await app.me.call('POST', '/api/rules', FORWARD)).toMatchObject({ status: 409, body: { error: expect.stringContaining('security key') } });
    const key = await addKey(app.me);
    vi.setSystemTime(AT + 10 * MINUTE);
    expect(await app.me.call('POST', '/api/rules', FORWARD)).toMatchObject({ status: 403, body: { key: 'fresh' } });
    // A rule that forwards nothing needs no key.
    expect((await app.me.call('POST', '/api/rules', { match: { from: ['other@example.com'] }, label: 'receipts' })).status).toBe(200);

    const asked = await app.me.call('POST', '/api/keys/check/start', {});
    expect((await app.me.call('POST', '/api/keys/check', { response: key.get(options(asked)) })).status).toBe(200);
    const made = await app.me.call('POST', '/api/rules', FORWARD);
    expect(made.status).toBe(200);

    // Changing it, even to forward nowhere, needs the key again.
    vi.setSystemTime(AT + 20 * MINUTE);
    const edit = { id: made.body['id'], match: { from: [SHOP] }, label: 'receipts' };
    expect(await app.me.call('POST', '/api/rules/edit', edit)).toMatchObject({ status: 403, body: { key: 'fresh' } });
  });

  it('names a sender or domain, only archives, and never hangs on a condition in words', async () => {
    const { me } = await ready();
    expect(await me.call('POST', '/api/rules', { ...FORWARD, match: { subjectContains: ['receipt'] } })).toMatchObject({
      status: 409,
      body: { error: 'A rule that forwards needs a sender or a domain to match.' },
    });
    expect((await me.call('POST', '/api/rules', { ...FORWARD, when: 'receipts over $100' })).status).toBe(409);
    expect((await me.call('POST', '/api/rules', { ...FORWARD, forward: 'not an address' })).status).toBe(409);
    for (const says of [{ disposition: 'spam' }, { label: 'receipts', disposition: undefined }])
      expect(await me.call('POST', '/api/rules', { ...FORWARD, ...says })).toMatchObject({
        status: 409,
        body: { error: 'A rule that forwards archives what it sends, and gives it no label of its own.' },
      });
  });
});
