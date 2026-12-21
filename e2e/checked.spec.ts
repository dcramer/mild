import type { Page } from '@playwright/test';
import { PHONE, expect, test } from './fixture.ts';
import { TOUCH, pull } from './touch.ts';
import { pointAt, tooltip } from './wait.ts';
import { patchJson } from './network.ts';

/**
 * How long a check may take to settle: the page waits on a whole pass, asking every 1.5 s whether it has ended, and on
 * CI's runner beside three other workers a pass alone can take over 5 s.
 */
const PASS = { timeout: 20_000 };

/** The rail's time, pressed to check Gmail now. */
const checked = (page: Page) => page.getByRole('button', { name: /Check(ing)? Gmail/ });

test.describe('When Mild last checked Gmail', () => {
  test('the rail says how long ago, checks as the page opens, checks again when pressed, and names each mailbox’s time when pointed at', async ({ page }) => {
    await page.goto('/');
    const time = checked(page);
    // No tick runs here, so nothing has looked yet: pressed, it says when once the pass that look began has ended.
    await expect(time).toHaveAccessibleName('Check Gmail now, not checked yet');
    await time.click();
    await expect(time).toHaveAccessibleName('Check Gmail now, last checked just now', PASS);
    await expect(time).toHaveText(/now$/);
    await pointAt(time);
    await expect(tooltip(page)).toContainText('me@example.org');
    await expect(tooltip(page)).toContainText('just now');
  });
});

/** The page's look at Gmail, each held until the test lets it go. */
async function holdLooks(page: Page) {
  const held: (() => Promise<void>)[] = [];
  let asked = 0;
  await page.route('**/api/look', (route) => {
    asked++;
    held.push(() => route.continue());
  });
  return {
    asked: () => asked,
    release: () => Promise.all(held.splice(0).map((answer) => answer())),
  };
}

/** Plays the page going away and coming back, as a phone's installed app does. */
const away = (page: Page, gone: () => Promise<void>) =>
  (async () => {
    const show = (state: string) =>
      page.evaluate(`Object.defineProperty(document, 'visibilityState', { value: '${state}', configurable: true });
        document.dispatchEvent(new Event('visibilitychange'))`);
    await show('hidden');
    await gone();
    await show('visible');
  })();

test.describe('Opened on a late time', () => {
  test('checks at once, saying it is checking rather than late, and is not late once Mild has looked', async ({ page }) => {
    const looks = await holdLooks(page);
    // Mild last looked 40 min ago, until the page asks it to look.
    await patchJson(page, '**/api/manage*', (manage) =>
      looks.asked() > 0 ? manage : { ...manage, accounts: manage.accounts.map((a: object) => ({ ...a, checkedAt: Date.now() - 40 * 60_000 })) },
    );
    await page.goto('/');
    const time = checked(page);
    await expect(time).toHaveAccessibleName('Checking Gmail, last checked 40 min ago');
    await expect(time).not.toHaveClass(/text-highlight/);
    await expect.poll(looks.asked).toBe(1);

    await looks.release();
    await expect(time).toHaveAccessibleName('Check Gmail now, last checked just now', PASS);
  });

  test('come back to after a while, checks again, and is late only if Mild still is once it has', async ({ page }) => {
    await page.clock.install();
    await page.goto('/');
    const time = checked(page);
    await time.click();
    await expect(time).toHaveAccessibleName('Check Gmail now, last checked just now', PASS);

    const looks = await holdLooks(page);
    await away(page, () => page.clock.fastForward('40:00'));
    await expect(time).toHaveAccessibleName('Checking Gmail, last checked 40 min ago');
    await expect(time).not.toHaveClass(/text-highlight/);
    await expect.poll(looks.asked).toBe(1);

    // Mild looks at most once a minute, and this page's clock is 40 minutes ahead of it: it is still late.
    await looks.release();
    await expect(time).toHaveAccessibleName('Check Gmail now, last checked 40 min ago');
    await expect(time).toHaveClass(/text-highlight/);
  });
});

test.describe('Opened on a late time, on a phone', () => {
  test.use({ viewport: PHONE });

  test('the menu button turns while Mild checks, in place of the late dot', async ({ page }) => {
    const looks = await holdLooks(page);
    await patchJson(page, '**/api/manage*', (manage) => ({
      ...manage,
      accounts: manage.accounts.map((a: object) => ({ ...a, checkedAt: Date.now() - 40 * 60_000 })),
    }));
    await page.goto('/');
    const menu = page.getByRole('button', { name: 'Menu' });
    await expect(menu).toHaveAttribute('aria-busy', 'true');
    await expect.poll(looks.asked).toBe(1);
    // Still late once the look is done, past how long the page waits on it.
    await page.clock.install();
    await looks.release();
    await page.clock.fastForward('00:31');
    await expect(menu).not.toHaveAttribute('aria-busy', PASS);
  });
});

test.describe('Pull to refresh', () => {
  test.use({ variant: 'inbox', ...TOUCH });

  test('pulled down from the top of Inbox on a phone, says when Mild last checked, checks once let go past the line, and goes back up', async ({ page }) => {
    await page.goto('/inbox');
    await expect(page.getByRole('row', { name: /This week in widgets/ })).toBeVisible();
    const indicator = page.getByRole('status').filter({ hasText: /Pull to check|Checked|Release|Checking|Up to date/ });
    // No tick runs here, so nothing has looked yet. Let go short of the line: nothing is checked.
    await pull(page, 300, 340, () => expect(indicator).toContainText('Pull to check Gmail'));
    await expect(indicator).toHaveCount(0);

    await pull(page, 300, 560, () => expect(indicator).toContainText('Release to check'));
    await expect(indicator).toContainText('Up to date', PASS);
    await expect(indicator).toHaveCount(0);
    // Once back up, nothing holds the list: a transform left on it would pin what is fixed inside it to the list.
    await expect(page.locator('.pull')).not.toHaveAttribute('data-pulled');
    await pull(page, 300, 340, () => expect(indicator).toContainText('Checked just now'));
    await expect(indicator).toHaveCount(0);
  });
});
