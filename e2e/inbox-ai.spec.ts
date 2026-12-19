import { expect, PHONE, test } from './fixture.ts';
import { param, query, settled } from './wait.ts';
import { inboxRow, inboxRows, inboxSearch } from './inbox.ts';

test.describe('Inbox, with the model', () => {
  test.use({ variant: 'inbox' });

  test('Ask turns words into filters the reader can see and clear, and says what it cannot narrow by', async ({ page }) => {
    await page.goto('/inbox');
    await expect(inboxRows(page)).toHaveCount(19);
    const search = inboxSearch(page);

    await search.fill('unanswered');
    const ai = page.getByRole('button', { name: 'AI search' });
    await ai.click();
    await expect(page.getByText('Mild cannot tell which mail you have answered.')).toBeVisible();
    await search.fill('');
    await expect(page.getByText('Mild cannot tell which mail you have answered.')).toHaveCount(0);
    await expect(inboxRows(page)).toHaveCount(19);

    await search.fill('utility');
    await search.press('Tab');
    await page.keyboard.press('Tab');
    await expect(ai).toBeFocused();
    await page.keyboard.press('Enter');
    await param(page, 'from').toBe('billing@utility.example.net');
    await expect(search).toHaveValue('');
    const chip = page.getByRole('button', { name: 'Clear From: billing@utility.example.net' });
    await expect(chip).toBeVisible();
    await expect(inboxRows(page)).toHaveCount(1);
    await expect(inboxRow(page, 'Your March bill')).toBeVisible();

    await chip.click();
    await param(page, 'from').toBe(null);
    await expect(inboxRows(page)).toHaveCount(19);
  });

  test('Ask turns what mail says into words for the search, beside the sender it found', async ({ page }) => {
    await page.goto('/inbox');
    await expect(inboxRows(page)).toHaveCount(19);
    const search = inboxSearch(page);
    await search.fill('utility about ready');
    await page.getByText('AI search', { exact: true }).filter({ visible: true }).click();
    await param(page, 'from').toBe('billing@utility.example.net');
    await expect(search).toHaveValue('ready');
    await param(page, 'q').toBe('ready');
    await expect(inboxRows(page)).toHaveCount(1);
    await expect(inboxRow(page, 'Your March bill')).toBeVisible();

    await search.fill('ready nowhere');
    await expect(page.getByText('No results in all mail')).toBeVisible();
  });

  test('a late answer cannot replace a newer search', async ({ page }) => {
    await page.goto('/inbox');
    await expect(inboxRows(page)).toHaveCount(19);
    const pending = Promise.withResolvers<void>();
    await page.route('**/api/mail/ask', async (route) => {
      await pending.promise;
      await route.continue();
    });
    const answered = page.waitForResponse('**/api/mail/ask');
    const search = inboxSearch(page);
    try {
      await search.fill('utility');
      await page.getByText('AI search', { exact: true }).filter({ visible: true }).click();
      await search.fill('1042');
      await search.press('Enter');
      await expect(inboxRow(page, 'Your order has shipped')).toBeVisible();
    } finally {
      pending.resolve();
    }
    await (await answered).finished();
    await settled(page);
    await expect(inboxRow(page, 'Your order has shipped')).toBeVisible();
    await query(page).toBe('?q=1042');
  });

  test('on a phone an answer with only filters shows the results, and Back clears it', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/inbox');
    const search = inboxSearch(page);
    await search.fill('utility');
    await page.getByText('AI search', { exact: true }).filter({ visible: true }).click();
    await param(page, 'from').toBe('billing@utility.example.net');
    await expect(search).toHaveValue('');
    await expect(page.getByRole('button', { name: 'Clear From: billing@utility.example.net' })).toBeVisible();
    await expect(page.getByRole('complementary', { name: 'Filters' })).toHaveCount(0);
    await expect(page.getByRole('row').filter({ hasText: 'Your March bill' })).toBeVisible();
    await page.getByRole('banner').getByRole('button', { name: 'Back' }).click();
    await query(page).toBe('');
    await expect(page.getByRole('banner').getByRole('button', { name: 'Menu' })).toBeVisible();
  });
});
