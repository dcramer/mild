import { generateKeyPairSync, randomBytes } from 'node:crypto';
import type { Page } from '@playwright/test';
import { expect, test } from './fixture.ts';
import { forward, patchJson } from './network.ts';
import { settings } from './settings.ts';
import { section } from './parts.ts';
import { ruleDialog, rulePanel, writeRule } from './rule.ts';

const DAY = 86_400_000;

/** `test`, for one where Mild refuses a change until the key is used again (403): the browser logs the refusal. */
const refusedUntilKey = test.extend({ allow: async ({ allow }, use) => use([...allow, 'status of 403']) });

/**
 * At `localhost`: a security key is bound to a name, and WebAuthn refuses an address by number. The session cookie
 * goes with it.
 */
async function atLocalhost(page: Page, sift: { url: string; cookie: string }) {
  const url = sift.url.replace('127.0.0.1', 'localhost');
  await page.context().addCookies([{ name: 'sift_session', value: sift.cookie, url, httpOnly: true }]);
  return url;
}

/** A key in the browser, as Chrome's virtual authenticator holds one, for `localhost`. */
async function keyInBrowser(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'usb', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const credentialId = randomBytes(16);
  await cdp.send('WebAuthn.addCredential', {
    authenticatorId,
    credential: {
      credentialId: credentialId.toString('base64'),
      isResidentCredential: true,
      rpId: 'localhost',
      privateKey: privateKey.export({ format: 'der', type: 'pkcs8' }).toString('base64'),
      userHandle: Buffer.from('mild-person-1').toString('base64'),
      signCount: 0,
    },
  });
  return credentialId.toString('base64url');
}

test.describe('Security keys', () => {
  test('with none, Settings offers one, added straight after signing in with Google again', async ({ page }) => {
    await page.goto('/?settings=1');
    const group = section(settings(page), 'Security keys');
    await expect(group.getByText('With a key, Mild asks for it once a day')).toBeVisible();
    await expect(group.getByText('You sign in with Google again first.')).toBeVisible();
    await expect(group.getByRole('link', { name: 'Add key' })).toHaveAttribute('href', '/auth/login?for=key');
  });

  test('the day’s check is all the page shows until the key answers it', async ({ page, sift }) => {
    const url = await atLocalhost(page, sift);
    const id = await keyInBrowser(page);
    let checked = false;
    const answered: unknown[] = [];
    await patchJson(page, '**/api/session*', (session) => ({ ...session, keys: true, keyHere: true, keyUntil: checked ? Date.now() + DAY : null }));
    await page.route('**/api/keys/check/start', (route) =>
      route.fulfill({
        json: {
          options: {
            challenge: randomBytes(32).toString('base64url'),
            rpId: 'localhost',
            allowCredentials: [],
            userVerification: 'preferred',
            timeout: 60_000,
          },
        },
      }),
    );
    await page.route('**/api/keys/check', async (route) => {
      answered.push(route.request().postDataJSON());
      checked = true;
      await route.fulfill({ json: { ok: true } });
    });
    await page.goto(`${url}/rules`);
    await expect(page.getByText('Use your security key.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Rules' })).toHaveCount(0);
    await page.getByRole('button', { name: 'Use security key' }).click();
    await expect(page.getByRole('heading', { name: 'Rules' })).toBeVisible();
    expect(answered).toEqual([{ response: expect.objectContaining({ id, type: 'public-key' }) }]);
  });

  test('where Mild requires a key, adding one is all the page offers until it is added', async ({ page, sift }) => {
    const url = await atLocalhost(page, sift);
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('WebAuthn.enable');
    await cdp.send('WebAuthn.addVirtualAuthenticator', {
      options: {
        protocol: 'ctap2',
        transport: 'usb',
        hasResidentKey: true,
        hasUserVerification: true,
        isUserVerified: true,
        automaticPresenceSimulation: true,
      },
    });
    let added = false;
    let fresh = false;
    const answered: unknown[] = [];
    await patchJson(page, '**/api/session*', (session) => ({ ...session, keys: added, keyMissing: !added, keyUntil: added ? Date.now() + DAY : null }));
    await page.route('**/api/keys?*', (route) => route.fulfill({ json: { keys: [], mayAddFirst: fresh } }));
    await page.route('**/api/keys/add/start', (route) =>
      route.fulfill({
        json: {
          options: {
            challenge: randomBytes(32).toString('base64url'),
            rp: { name: 'Mild', id: 'localhost' },
            user: { id: Buffer.from('mild-person-1').toString('base64url'), name: 'me@example.com', displayName: 'me@example.com' },
            pubKeyCredParams: [{ type: 'public-key', alg: -7 }],
            timeout: 60_000,
            attestation: 'none',
            authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
          },
        },
      }),
    );
    await page.route('**/api/keys/add', async (route) => {
      answered.push(route.request().postDataJSON());
      added = true;
      await route.fulfill({ json: { ok: true } });
    });

    await page.goto(`${url}/rules`);
    await expect(page.getByText('Add a security key.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Rules' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Sign in with Google again' })).toHaveAttribute('href', '/auth/login?for=key');

    // Straight after signing in with Google.
    fresh = true;
    await page.reload();
    await page.getByRole('button', { name: 'Add security key' }).click();
    await expect(page.getByRole('heading', { name: 'Rules' })).toBeVisible();
    expect(answered).toEqual([{ response: expect.objectContaining({ type: 'public-key' }) }]);
  });

  test('with keys only for another address, adding one here is all the page offers', async ({ page }) => {
    await patchJson(page, '**/api/session*', (session) => ({ ...session, keys: true, keyHere: false, keyUntil: null }));
    await page.goto('/rules');
    await expect(page.getByText('Add a security key for this address.')).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Rules' })).toHaveCount(0);
    await expect(page.getByRole('link', { name: 'Sign in with Google again' })).toHaveAttribute('href', '/auth/login?for=key');
  });

  test('a rule that forwards says Forward, and where to, on Rules and in its panel', async ({ page }) => {
    await patchJson(page, '**/api/rules?*', (reply) => ({
      ...reply,
      rules: reply.rules.map((rule: { match: { fromDomain?: string[] } }) =>
        rule.match.fromDomain?.includes('ci.example.org') ? { ...rule, forward: 'receipts@expenses.example.net' } : rule,
      ),
    }));
    await page.goto('/rules');
    const row = page.getByRole('row').filter({ hasText: 'ci.example.org' });
    await expect(row).toContainText('Forward');
    await expect(row).toContainText('to receipts@expenses.example.net');
    await row.getByRole('cell', { name: 'anyone at ci.example.org' }).click();
    const panel = rulePanel(page, 'anyone at ci.example.org');
    await expect(panel.getByText('receipts@expenses.example.net')).toBeVisible();
    await expect(panel.getByText('Forward', { exact: true })).toBeVisible();
  });

  test('Forward is offered beside a label, and after one a model gives', async ({ page }) => {
    await patchJson(page, '**/api/session*', (session) => ({ ...session, keys: true, keyHere: true, keyUntil: Date.now() + DAY }));
    await page.goto('/rules');
    const dialog = await writeRule(page);
    const pick = async (select: string, option: string) => {
      await dialog.getByRole('combobox', { name: select }).click();
      await page.getByRole('option', { name: option, exact: true }).click();
    };
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('noreply@example.com');
    await pick('Label it as', 'Leave in inbox');
    await dialog.getByRole('button', { name: 'Forward instead' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Label it as' })).toContainText('No label, just act');
    await expect(dialog.getByRole('combobox', { name: 'What happens to it' })).toContainText('Forward');
    await expect(dialog.getByRole('combobox', { name: 'Forward to' })).toBeEnabled();
    // Only what a model calls a receipt, of that sender's mail.
    await pick('Only when it is this label', 'Receipts');
    await expect(dialog.getByRole('combobox', { name: 'What happens to it' })).toContainText('Forward');
    await dialog.getByRole('combobox', { name: 'Forward to' }).fill('expenses@example.net');
    await expect(dialog.getByRole('button', { name: 'Add rule' })).toBeEnabled();
  });

  test('a rule described as forwarding comes back filled in with the address they wrote', async ({ page }) => {
    await patchJson(page, '**/api/session*', (session) => ({ ...session, keys: true, keyHere: true, keyUntil: Date.now() + DAY }));
    await page.goto('/rules');
    await page.getByRole('button', { name: 'Add a rule' }).click();
    const dialog = ruleDialog(page);
    await dialog.getByRole('textbox', { name: 'What should it do?' }).fill('Forward the deals from promo to expenses@example.net');
    await dialog.getByRole('button', { name: 'Fill in the rule' }).click();
    await expect(dialog.getByRole('combobox', { name: 'Value 1' })).toHaveValue('deals@promo.example.com');
    await expect(dialog.getByRole('combobox', { name: 'What happens to it' })).toContainText('Forward');
    await expect(dialog.getByRole('combobox', { name: 'Forward to' })).toHaveValue('expenses@example.net');
  });

  test('Forward is what a rule does, archiving what it sends, and only for someone with a key', async ({ page }) => {
    const forward = async () => {
      const dialog = await writeRule(page);
      await dialog.getByRole('combobox', { name: 'What happens to it' }).click();
      await page.getByRole('option', { name: 'Forward', exact: true }).click();
      return dialog;
    };
    await page.goto('/rules');
    let dialog = await forward();
    await expect(dialog.getByRole('combobox', { name: 'Forward to' })).toBeDisabled();
    await expect(dialog.getByText('Add a security key in Settings to forward mail.')).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('shop@example.com');
    await expect(dialog.getByRole('button', { name: 'Add rule' })).toBeDisabled();
    await dialog.getByRole('button', { name: 'Close' }).click();

    await patchJson(page, '**/api/session*', (session) => ({ ...session, keys: true, keyHere: true, keyUntil: Date.now() + DAY }));
    await page.reload();
    dialog = await forward();
    await expect(dialog.getByText(/sent there and archived.*Saving asks for your security key\./)).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: 'Forward to' })).toBeEnabled();
    await dialog.getByRole('combobox', { name: 'What happens to it' }).click();
    await page.getByRole('option', { name: 'Archive', exact: true }).click();
    await expect(dialog.getByRole('combobox', { name: 'Forward to' })).toHaveCount(0);
  });

  refusedUntilKey('a change that needs the key says so in Mild while the browser asks, and after it was closed or failed', async ({ page, sift }) => {
    const url = await atLocalhost(page, sift);
    await keyInBrowser(page);
    await patchJson(page, '**/api/session*', (session) => ({ ...session, keys: true, keyHere: true, keyUntil: Date.now() + DAY }));
    let fresh = false;
    await page.route('**/api/rules', (route) =>
      route.request().method() === 'POST' && !fresh
        ? route.fulfill({ status: 403, json: { error: 'Use your security key again first.', key: 'fresh' } })
        : forward(route).then((response) => route.fulfill({ response })),
    );
    const asked = Promise.withResolvers<void>();
    // The first is cancelled while it waits; the second is for another site, which the browser refuses.
    const rpIds = ['localhost', 'example.org'];
    await page.route('**/api/keys/check/start', async (route) => {
      const rpId = rpIds.shift() ?? 'localhost';
      await asked.promise;
      await route.fulfill({
        json: { options: { challenge: randomBytes(32).toString('base64url'), rpId, allowCredentials: [], userVerification: 'preferred', timeout: 60_000 } },
      });
    });
    await page.route('**/api/keys/check', async (route) => {
      fresh = true;
      await route.fulfill({ json: { ok: true } });
    });

    await page.goto(`${url}/rules`);
    const dialog = await writeRule(page);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('noreply@example.com');
    await dialog.getByRole('button', { name: 'Add rule' }).click();
    const ask = page.getByRole('dialog', { name: 'Use your security key' });
    await expect(ask).toContainText('Adding a rule that forwards mail needs your security key.');
    await expect(ask.getByRole('status')).toHaveText('Waiting for your key. Your browser or password manager is asking for it.');
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toHaveCount(0);
    await expect(dialog.getByRole('button', { name: 'Add rule' })).toBeEnabled();
    await expect(dialog.getByText('This needs your security key.')).toHaveCount(0);

    await dialog.getByRole('button', { name: 'Add rule' }).click();
    asked.resolve();
    await expect(ask.getByRole('button', { name: 'Try again' })).toBeVisible();
    await expect(ask.getByRole('status')).toHaveCount(0);
    await ask.getByRole('button', { name: 'Try again' }).click();
    await expect(ask).toHaveCount(0);
    await expect(dialog).toHaveCount(0);
  });
});
