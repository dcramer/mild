import type { Page } from '@playwright/test';
import { expect, test, PHONE } from './fixture.ts';
import { param, path, query } from './wait.ts';
import { reader, readerHeading } from './reader.ts';
import { sections } from './navigation.ts';
import { inboxRow, inboxRows, inboxSearch, proposedRule, searchInbox } from './inbox.ts';

/** The search a page shows: on a phone, the one in its top bar. */
const searchBox = (page: Page) => page.getByRole('searchbox').filter({ visible: true });

// Search as Gmail's: a place of its own, which Back returns to and then leaves for the list as it was; its operators; the words it found by marked.
test.describe('Search', () => {
  test.describe('in Inbox', () => {
    test.use({ variant: 'inbox' });

    test('Back from a conversation found returns to the search, and Back again to the inbox, not the page before', async ({ page }) => {
      await page.goto('/activity');
      await page.goto('/inbox');
      await expect(inboxRows(page)).toHaveCount(19);
      await expect(proposedRule(page, 'Keep Receipts from')).toBeVisible();

      await searchInbox(page, 'utility');
      await expect(inboxRows(page)).toHaveCount(1);
      // A rule Mild proposes is not something the search found.
      await expect(proposedRule(page, 'Keep Receipts from')).toHaveCount(0);
      await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
      await expect(readerHeading(page, 'Your March bill')).toBeVisible();

      await page.goBack();
      await expect(reader(page)).toHaveCount(0);
      await param(page, 'q').toBe('utility');
      await expect(inboxSearch(page)).toHaveValue('utility');

      await page.goBack();
      await path(page).toBe('/inbox');
      await query(page).toBe('');
      await expect(inboxSearch(page)).toHaveValue('');
      await expect(inboxRows(page)).toHaveCount(19);
    });

    test('Gmail’s operators narrow what it finds, and the words it found by are marked', async ({ page }) => {
      await page.goto('/inbox');
      await expect(inboxRows(page)).toHaveCount(19);

      await searchInbox(page, 'from:utility bill');
      await expect(inboxRows(page)).toHaveCount(1);
      await expect(inboxRow(page, 'Your March bill').locator('mark').filter({ visible: true })).toHaveText(['bill', 'bill']);

      await searchInbox(page, 'label:marketing');
      await expect(inboxRows(page)).toHaveCount(1);
      await expect(inboxRow(page, 'Winter sale starts now')).toBeVisible();

      await searchInbox(page, 'has:attachment');
      await expect(inboxRows(page)).toHaveCount(1);
      await expect(inboxRow(page, 'Notes from the review')).toBeVisible();

      await searchInbox(page, '"half off" -winter');
      await expect(page.getByText('No mail matches.')).toBeVisible();
      await searchInbox(page, '"half off" OR "the review"');
      await expect(inboxRows(page)).toHaveCount(2);
    });

    test('a message opened from a search has the words it was found by marked, in its text and in its own HTML', async ({ page }) => {
      await page.goto('/inbox');
      await searchInbox(page, 'bill ready');
      await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
      await expect(readerHeading(page, 'Your March bill')).toBeVisible();
      await expect(page.getByRole('article').locator('mark')).toHaveText(['bill', 'ready']);

      await page.goBack();
      await searchInbox(page, 'must');
      await inboxRow(page, '48 hours only: 30% off').getByRole('cell').nth(2).click();
      await expect(page.frameLocator('iframe[title="48 hours only: 30% off"]').locator('mark')).toHaveText(['must']);
    });

    test('suggests operators and people as you type, and offers the searches you opened something from', async ({ page }) => {
      await page.goto('/inbox');
      const search = inboxSearch(page);
      await search.fill('has');
      await page.getByRole('option', { name: 'has:attachment' }).click();
      await expect(search).toHaveValue('has:attachment ');
      await expect(inboxRow(page, 'Notes from the review')).toBeVisible();

      await search.fill('utili');
      const utility = page.getByRole('option', { name: /billing@utility\.example\.net/ });
      await expect(utility).toBeVisible();
      await search.press('ArrowDown');
      await expect(utility).toHaveAttribute('data-highlighted');
      await search.press('Enter');
      await expect(search).toHaveValue('from:billing@utility.example.net ');
      await param(page, 'q').toBe('from:billing@utility.example.net');
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
      await expect(readerHeading(page, 'Your March bill')).toBeVisible();

      await page.goBack();
      await expect(reader(page)).toHaveCount(0);
      await search.fill('');
      await page.getByRole('option', { name: 'from:billing@utility.example.net' }).click();
      await param(page, 'q').toBe('from:billing@utility.example.net');
      await expect(inboxRows(page)).toHaveCount(1);
    });

    test('asks Gmail for older mail than Inbox keeps, and keeps the text of what is opened', async ({ page }) => {
      await page.goto('/inbox');
      await searchInbox(page, 'lunch');
      await expect(inboxRow(page, 'Lunch on Thursday?')).toBeVisible();
      await page.getByRole('button', { name: 'Search older mail in Gmail' }).click();
      const older = page.getByRole('row').filter({ hasText: 'Lunch?' }).filter({ hasNotText: 'Thursday' }).filter({ visible: true });
      await expect(older).toBeVisible();
      await expect(page.getByRole('button', { name: 'More from Gmail' })).toHaveCount(0);

      await older.getByRole('cell').nth(1).click();
      await expect(readerHeading(page, 'Lunch?')).toBeVisible();
      await expect(page.getByRole('article').getByText('Lunch one day?')).toBeVisible();
    });

    test.describe('on a phone', () => {
      test.use({ viewport: PHONE });

      test('Back from a conversation found returns to the search screen, and Back again leaves it', async ({ page }) => {
        await page.goto('/inbox');
        const search = page.getByRole('banner').getByRole('combobox', { name: 'Search mail' });
        const leave = page.getByRole('banner').getByRole('button', { name: 'Back' });
        await search.click();
        await search.fill('utility');
        await search.blur();
        await page.getByRole('row').filter({ hasText: 'Your March bill' }).click();
        await expect(readerHeading(page, 'Your March bill')).toBeVisible();

        await page.goBack();
        await expect(reader(page)).toHaveCount(0);
        await expect(search).toHaveValue('utility');
        await expect(leave).toBeVisible();
        await expect(sections(page)).toBeHidden();

        await page.goBack();
        await path(page).toBe('/inbox');
        await query(page).toBe('');
        await expect(search).toHaveValue('');
        await expect(page.getByRole('banner').getByRole('button', { name: 'Menu' })).toBeVisible();
        await expect(sections(page)).toBeVisible();
      });
    });
  });

  test('a search that waits for typing to pause shows the address’s once a section or Back changed it', async ({ page }) => {
    await page.goto('/activity');
    await searchBox(page).fill('widgets');
    await param(page, 'q').toBe('widgets');

    await sections(page).getByRole('link', { name: 'Activity' }).click();
    await query(page).toBe('');
    await expect(searchBox(page)).toHaveValue('');

    await page.goBack();
    await param(page, 'q').toBe('widgets');
    await expect(searchBox(page)).toHaveValue('widgets');
    await page.goBack();
    await path(page).toBe('/activity');
    await query(page).toBe('');
    await expect(searchBox(page)).toHaveValue('');
  });
});
