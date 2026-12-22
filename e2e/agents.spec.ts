import type { Page } from '@playwright/test';
import { AxeBuilder } from '@axe-core/playwright';
import type { Agents, AskingAgent } from '../src/dashboard/types.ts';
import { expect, test } from './fixture.ts';
import { settings } from './settings.ts';

const BACK = 'https://agent.example.com/callback';
const ASK = new URLSearchParams({
  client_id: 'https://agent.example.com/client.json',
  redirect_uri: BACK,
  response_type: 'code',
  code_challenge: 'c'.repeat(43),
  code_challenge_method: 'S256',
  state: 's',
}).toString();

/** An agent at an address this machine cannot reach: what Mild says of it, and what it is told (tests/api/agents.test.ts has Mild's side). */
async function asking(page: Page, agent: Partial<AskingAgent> = {}) {
  const told: unknown[] = [];
  const said: AskingAgent = { name: 'Helper', host: 'agent.example.com', redirect: 'agent.example.com', local: false, scopes: ['read', 'change'], ...agent };
  await page.route('**/api/agents/ask?*', (route) => route.fulfill({ json: said }));
  await page.route('**/api/agents/answer', async (route) => {
    told.push((route.request().postDataJSON() as { scopes: unknown }).scopes);
    await route.fulfill({ json: { to: `${BACK}?state=s` } });
  });
  await page.route(`${BACK}*`, (route) => route.fulfill({ contentType: 'text/html', body: '<title>Back</title><h1>Back at Helper</h1>' }));
  await page.goto(`/connect?${ASK}`);
  await expect(page.getByText('Connect Helper?')).toBeVisible();
  return told;
}

test('an agent asking to connect may only look unless the person says more, and they go back to it', async ({ page }) => {
  const told = await asking(page, { local: true });
  await expect(page.getByText(/Mild can’t check that/)).toBeVisible();
  await expect(page.getByRole('radio', { name: /^Look Your/ })).toBeChecked();
  expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('heading', { name: 'Back at Helper' })).toBeVisible();
  expect(told).toEqual([['read']]);

  await page.goto(`/connect?${ASK}`);
  await page.getByRole('radio', { name: /^Look and change/ }).click();
  await page.getByRole('button', { name: 'Connect' }).click();
  await expect(page.getByRole('heading', { name: 'Back at Helper' })).toBeVisible();
  await page.goto(`/connect?${ASK}`);
  await page.getByRole('button', { name: 'Cancel' }).click();
  await expect(page.getByRole('heading', { name: 'Back at Helper' })).toBeVisible();
  expect(told).toEqual([['read'], ['read', 'change'], null]);
});

test('someone signed out signs in first, and comes back to what the agent asked', async ({ page }) => {
  await page.context().clearCookies();
  await page.goto(`/connect?${ASK}`);
  await expect(page.getByRole('link', { name: 'Sign in with Google' })).toHaveAttribute('href', `/auth/login?to=${encodeURIComponent(`/connect?${ASK}`)}`);
});

test('Settings has the address an agent connects by, and removes one let in', async ({ page, baseURL }) => {
  let agents: Agents['agents'] = [{ id: 'a1', name: 'Helper', host: 'agent.example.com', scopes: ['read', 'change'], added: 0, used: 0 }];
  await page.route(/\/api\/agents(\?|$)/, (route) => route.fulfill({ json: { agents } }));
  await page.route('**/api/agents/remove', async (route) => {
    agents = [];
    await route.fulfill({ json: { ok: true } });
  });
  await page.goto('/?settings=1');
  const panel = settings(page);
  await expect(panel.getByText(`${baseURL}/api/mcp`)).toBeVisible();
  await expect(panel.getByText(/^Look and change · agent\.example\.com/)).toBeVisible();
  await panel.getByRole('button', { name: 'Remove Helper' }).click();
  await page.getByRole('dialog', { name: 'Remove Helper?' }).getByRole('button', { name: 'Remove agent' }).click();
  await expect(panel.getByText('agent.example.com')).toHaveCount(0);
});
