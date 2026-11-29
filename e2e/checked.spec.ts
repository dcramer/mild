import type { Page } from '@playwright/test';
import { expect, test } from './fixture.ts';
import { TOUCH, pull } from './touch.ts';
import { pointAt, tooltip } from './wait.ts';

/** The rail's time, pressed to check Gmail now. */
const checked = (page: Page) => page.getByRole('button', { name: /Check(ing)? Gmail/ });

test.describe('When Mild last checked Gmail', () => {
  test('the rail says how long ago, checks as the page opens, checks again when pressed, and names each mailbox’s time when pointed at', async ({ page }) => {
    await page.goto('/');
    const time = checked(page);
    // Nothing had checked: the page asks as it opens, and says when once the pass that look began has ended.
    await expect(time).toHaveAccessibleName('Check Gmail now, last checked just now');
    await expect(time).toHaveText(/now$/);
    await time.click();
    await expect(time).toHaveAccessibleName('Check Gmail now, last checked just now');
    await pointAt(time);
    await expect(tooltip(page)).toContainText('me@example.org');
    await expect(tooltip(page)).toContainText('just now');
  });
});

test.describe('Pull to refresh', () => {
  test.use({ variant: 'inbox', ...TOUCH });

  test('pulled down from the top of Inbox on a phone, says when Mild last checked, checks once let go past the line, and goes back up', async ({ page }) => {
    await page.goto('/inbox');
    await expect(page.getByRole('row', { name: /This week in widgets/ })).toBeVisible();
    const indicator = page.getByRole('status').filter({ hasText: /Checked|Release|Checking|Up to date/ });
    // Let go short of the line: nothing is checked.
    await pull(page, 300, 340, () => expect(indicator).toContainText('Checked'));
    await expect(indicator).toHaveCount(0);

    await pull(page, 300, 560, () => expect(indicator).toContainText('Release to check'));
    await expect(indicator).toContainText('Up to date');
    await expect(indicator).toHaveCount(0);
  });
});
