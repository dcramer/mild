import type { Page } from '@playwright/test';
import type { ManageState } from '../src/dashboard/types.ts';
import { expect, test, PHONE } from './fixture.ts';
import { boxOf, path, pointAt, sideScroll, tooltip } from './wait.ts';
import { senderPage, phoneMenu, sections } from './navigation.ts';
import { patchJson } from './network.ts';
import { settings } from './settings.ts';
import { ME } from './mailboxes.ts';

test.describe('When a Google sign-in expired', () => {
  // A service worker's page is out of reach of page.route.
  test.use({ serviceWorkers: 'block' });

  test('Reconnect signs in again and comes back to the same page', async ({ page }) => {
    await patchJson(page, '**/api/manage*', (manage) => ({ ...manage, activity: { ...manage.activity, expired: [ME] } }));
    await page.clock.install();
    await page.goto('/rules/r-1');
    const heading = page.getByRole('heading', { name: 'Rules', level: 1 });
    await expect(heading).toBeVisible();
    // The page came drawn with the server's own; a minute on it asks again, and gets the reply above.
    await page.clock.runFor(60_000);
    await page.clock.resume();
    const notice = page.getByRole('status').filter({ hasText: 'Google sign-in expired' });
    await expect(notice).toBeVisible();
    // At the top of the page, over its title.
    const [over, title] = [await boxOf(notice), await boxOf(heading)];
    expect(over.y + over.height).toBeLessThanOrEqual(title.y);
    await expect(page.getByRole('link', { name: 'Reconnect' }).filter({ visible: true })).toHaveAttribute(
      'href',
      `/auth/login?to=${encodeURIComponent('/rules/r-1')}`,
    );
  });

  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;

  test('one Google will end within two days says when, with Reconnect, before it does', async ({ page }) => {
    const now = new Date('2026-11-20T12:00:00').getTime();
    let ends = now + 3 * DAY;
    await patchJson(page, '**/api/manage*', (manage: ManageState) => ({ ...manage, accounts: manage.accounts.map((a) => ({ ...a, signInEnds: ends })) }));
    await page.clock.install({ time: now });
    await page.goto('/labels');
    await expect(page.getByRole('heading', { name: 'Labels', level: 1 })).toBeVisible();
    const asked = page.waitForResponse('**/api/manage*');
    await page.clock.runFor(60_000);
    await asked;
    await expect(page.getByRole('status').filter({ hasText: 'Google sign-in' })).toHaveCount(0);

    ends = now + DAY + 2 * HOUR;
    await page.clock.runFor(60_000);
    await page.clock.resume();
    await expect(page.getByRole('status').filter({ hasText: 'Google sign-in ends tomorrow at 2:00 PM' })).toBeVisible();
    await expect(page.getByRole('link', { name: 'Reconnect' }).filter({ visible: true })).toHaveAttribute(
      'href',
      `/auth/login?to=${encodeURIComponent('/labels')}`,
    );
  });
});

test.describe("Mild's line", () => {
  test('says how long since Mild checked Gmail and what the model cost over 30 days, and the cost previews each window', async ({ page }) => {
    await page.goto('/');
    const banner = page.getByRole('banner');
    const cost = banner.getByRole('link', { name: /30D$/ }).filter({ visible: true });
    await expect(cost).toHaveText('$0 30D');
    // Each mailbox's own time when pointed at. Pointed at once the cost has arrived, which moves it left.
    const checked = banner.getByRole('button', { name: 'Check Gmail now' }).filter({ visible: true });
    // No tick runs here, so Mild has not looked yet.
    await expect(checked).toHaveAccessibleName('Check Gmail now, not checked yet');
    await expect(checked).toHaveText(/–$/);
    await pointAt(checked);
    await expect(tooltip(page)).toContainText(/^me@example\.orgNot checked yet/);
    await expect(cost).toHaveAttribute('href', '/activity');
    await expect(page.getByText(/without a model/)).toHaveCount(0);

    await pointAt(cost);
    for (const window of ['24H', '7D', '30D']) await expect(page.getByRole('term').filter({ hasText: window })).toBeVisible();
    // For review's own Today is a heading over its rows.
    await expect(page.getByText('Today', { exact: true }).and(page.locator(':not(th)'))).toBeVisible();
  });

  test("on a phone, the bar is the menu and the list's search, and the menu shows the line and the costs above the account", async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/');
    const banner = page.getByRole('banner');
    await expect(banner.getByRole('searchbox', { name: 'Search senders and subjects' })).toBeVisible();
    await expect(banner.getByRole('link', { name: /30D$/ })).toHaveCount(0);
    // The page's title says where you are, right under the bar.
    await expect(banner.getByText('For review').filter({ visible: true })).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'For review', level: 1 })).toBeVisible();
    await sideScroll(page).toBe(0);

    await page.getByRole('button', { name: 'Menu' }).click();
    const menu = phoneMenu(page);
    await expect(menu.getByRole('link', { name: /30D$/ })).toHaveText('$0 30D');
    for (const window of ['24H', '7D', '30D']) await expect(menu.getByRole('term').filter({ hasText: window })).toBeVisible();
    await expect(menu.getByText(ME)).toBeVisible();
    await expect(menu.getByRole('button', { name: 'Sign out' })).toBeVisible();
    await menu.getByRole('button', { name: 'Settings' }).click();
    await expect(settings(page)).toBeVisible();
  });
});

test.describe('The sections', () => {
  // A service worker's page is out of reach of page.route.
  test.use({ serviceWorkers: 'block' });

  test('on a desktop they run down the left of the page, the current one marked', async ({ page }) => {
    await page.goto('/activity');
    const links = sections(page);
    const [rail, title] = [await boxOf(links), await boxOf(page.getByRole('heading', { name: 'Activity', level: 1 }))];
    expect(rail.x + rail.width).toBeLessThanOrEqual(title.x);
    expect(rail.height).toBeGreaterThan(rail.width);
    await expect(links.getByRole('link', { name: 'Activity' })).toHaveAttribute('aria-current', 'page');
    await expect(links.getByRole('link', { name: 'Labels' })).not.toHaveAttribute('aria-current');
    await expect(page.getByRole('button', { name: 'Menu' })).toHaveCount(0);
  });

  test('on a phone they run along the foot of the screen, the current one marked, and the menu lists them too', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/activity');
    const tabs = sections(page);
    await expect(tabs.getByRole('link', { name: 'Activity' })).toHaveAttribute('aria-current', 'page');
    const foot = await boxOf(tabs);
    expect(foot.y + foot.height).toBeGreaterThanOrEqual(PHONE.height - 1);
    expect(foot.width).toBeGreaterThan(foot.height);
    await tabs.getByRole('link', { name: 'Rules' }).click();
    await path(page).toBe('/rules');
    await expect(tabs.getByRole('link', { name: 'Rules' })).toHaveAttribute('aria-current', 'page');
    // Labels is where Mild is set up: the menu has it, the bar does not.
    await expect(tabs.getByRole('link', { name: 'Labels' })).toHaveCount(0);

    await page.getByRole('button', { name: 'Menu' }).click();
    const listed = sections(phoneMenu(page));
    await expect(listed.getByRole('link', { name: 'Rules' })).toHaveAttribute('aria-current', 'page');
    await listed.getByRole('link', { name: 'Labels' }).click();
    await path(page).toBe('/labels');
    await expect(phoneMenu(page)).toHaveCount(0);
  });

  test('each opens as it is pressed, without waiting on the server', async ({ page }) => {
    // Whatever is asked for on a press waits until the end, as a server starting cold would make it.
    let answer = () => {};
    const answered = new Promise<void>((done) => (answer = done));
    await page.route(/[?&]_rsc=/, async (route) => {
      if (!route.request().headers()['next-router-prefetch']) await answered;
      await route.continue();
    });
    const ahead = new Set<string>();
    page.on('requestfinished', (request) => {
      if (request.headers()['next-router-segment-prefetch']?.endsWith('__PAGE__')) ahead.add(new URL(request.url()).pathname);
    });
    await page.goto('/');
    await expect.poll(() => ['/activity', '/labels', '/rules'].filter((screen) => !ahead.has(screen))).toEqual([]);

    const links = sections(page).first();
    // For review last: the router keeps nothing of the screen the page opened on, so going back asks again, behind it.
    for (const name of ['Activity', 'Labels', 'Rules', 'For review']) {
      await links.getByRole('link', { name }).click();
      await expect(page.getByRole('heading', { name, level: 1 })).toBeVisible();
    }
    answer();
  });
});

test.describe('While the reader waits', () => {
  // A service worker's page is out of reach of page.route.
  test.use({ serviceWorkers: 'block' });

  /** Holds every request matching `url` until the returned function is called. */
  async function holdRequests(page: Page, url: string) {
    let release = () => {};
    const released = new Promise<void>((done) => (release = done));
    await page.route(url, async (route) => {
      await released;
      await route.continue();
    });
    return release;
  }

  test('the loading bar runs while a screen has none of its data, and stops when it arrives', async ({ page }) => {
    await page.goto('/');
    await expect(page.getByRole('heading', { name: 'For review', level: 1 })).toBeVisible();
    await expect(page.locator('.loading-bar')).toHaveCount(0);

    const release = await holdRequests(page, '**/api/decisions?*');
    await sections(page).first().getByRole('link', { name: 'Activity' }).click();
    await expect(page.getByRole('heading', { name: 'Activity', level: 1 })).toBeVisible();
    await expect(page.locator('.loading-bar')).toHaveCount(1);
    release();
    await expect(page.locator('.loading-bar')).toHaveCount(0);
  });

  test("a sender's page is drawn with the name and the loading bar before the browser knows who is signed in", async ({ page }) => {
    const release = await holdRequests(page, '**/api/session?*');
    await page.goto(senderPage('ada@example.org'));
    await expect(page.getByRole('link', { name: 'Mild' })).toBeVisible();
    await expect(sections(page)).toHaveCount(0);
    await expect(page.locator('.loading-bar')).toHaveCount(1);
    release();
    await expect(page.getByRole('heading', { name: 'Ada Lovelace', level: 1 })).toBeVisible();
  });
});

test.describe("Mild's line, after a pass with Mild on", () => {
  test.use({ variant: 'on' });

  test('the cost previews what Mild saved over each window, above what the model cost', async ({ page }) => {
    await page.goto('/');
    const cost = page.getByRole('banner').getByRole('link', { name: /30D$/ }).filter({ visible: true });
    await expect(cost).toHaveText('$0 30D');
    await pointAt(cost);
    await expect(page.getByText('Saved', { exact: true })).toBeVisible();
    await expect(page.getByText('Model', { exact: true })).toBeVisible();
    await expect(page.getByRole('definition').filter({ hasText: /^10 s$/ })).toHaveCount(3);
  });
});
