import type { Page } from '@playwright/test';
import { expect, test, PHONE } from './fixture.ts';
import { boxOf, param, path, query, scrolled } from './wait.ts';
import { reader, readerHeading } from './reader.ts';
import { sections } from './navigation.ts';
import { requestsTo } from './network.ts';
import { inboxRow, inboxRows, inboxSearch, proposedRule, searchInbox } from './inbox.ts';

/** The search a page shows: on a phone, the one in its top bar. */
const searchBox = (page: Page) => page.getByRole('searchbox').filter({ visible: true });

// Search as Gmail's: a place of its own, which Back returns to and then leaves for the list as it was; its operators; the words it found by marked.
test.describe('Search', () => {
  test.describe('in Inbox', () => {
    test.use({ variant: 'inbox' });

    test('Enter searches the words, and clicking in the result query just places the caret', async ({ page }) => {
      await page.goto('/inbox');
      await expect(inboxRows(page)).toHaveCount(19);
      const calls = requestsTo(page, '/api/mail/ask');
      const search = inboxSearch(page);
      await page.keyboard.press('/');
      await expect(search).toBeFocused();
      await search.fill('utility');
      await expect(page.getByRole('option', { name: /billing@utility/ })).toBeVisible();
      await search.press('Enter');
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expect(search).not.toBeFocused();
      await expect(page.getByText('1 result in all mail', { exact: true })).toBeVisible();
      await expect(inboxRow(page, 'Your March bill')).toBeVisible();
      expect(calls()).toBe(0);

      await search.click();
      await search.click();
      await expect(search).toHaveValue('utility');
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await search.press('ArrowDown');
      await expect(page.getByRole('listbox')).toBeVisible();
      await search.press('Escape');
      await expect(page.getByRole('listbox')).toHaveCount(0);
      await expect(search).toHaveValue('utility');
      await search.press('Escape');
      await query(page).toBe('');
      await expect(inboxRows(page)).toHaveCount(19);
    });

    test('a slow search never reports a miss or offers Gmail before Mild answers', async ({ page }) => {
      await page.goto('/inbox');
      await expect(inboxRows(page)).toHaveCount(19);
      const pending = Promise.withResolvers<void>();
      await page.route('**/api/mail/threads**', async (route) => {
        await pending.promise;
        await route.continue();
      });
      const older = page.getByRole('button', { name: 'Search older mail in Gmail' });
      try {
        const asked = page.waitForRequest('**/api/mail/threads**');
        await searchInbox(page, '1042');
        await asked;
        await expect(page.getByText('Searching all mail…')).toBeVisible();
        await expect(page.getByLabel('Loading')).toHaveCount(0);
        await expect(page.getByText('No results in all mail')).toHaveCount(0);
        await expect(older).toHaveCount(0);
      } finally {
        pending.resolve();
      }
      await expect(inboxRow(page, 'Your order has shipped')).toBeVisible();
      await expect(older).toBeVisible();
      await expect(page.getByText('Searching all mail…')).toHaveCount(0);

      const next = Promise.withResolvers<void>();
      await page.route('**/api/mail/threads**', async (route) => {
        await next.promise;
        await route.continue();
      });
      try {
        await searchInbox(page, 'bill');
        await expect(page.getByText('Searching all mail…')).toBeVisible();
        await expect(inboxRows(page)).toHaveCount(0);
        await expect(older).toHaveCount(0);
      } finally {
        next.resolve();
      }
      await expect(inboxRow(page, 'Your March bill')).toBeVisible();
    });

    test('opens over the inbox, says why each row is there, and a press on what is dimmed closes it', async ({ page }) => {
      await page.goto('/inbox');
      await expect(inboxRows(page)).toHaveCount(19);
      const sheet = page.getByRole('region', { name: 'Search results' });
      // Far into the text of the message, which the row would not otherwise show.
      await searchInbox(page, 'look');
      await expect(sheet.getByRole('row').filter({ hasText: 'Re: Fix the release script' })).toContainText(/…\S.*Could you take a look\?/);
      await expect(sheet.locator('mark').filter({ visible: true })).toHaveText(['look']);
      await searchInbox(page, 'lovelace');
      await expect(sheet.locator('mark').filter({ visible: true })).toHaveText(['Lovelace', 'Lovelace']);
      await expect(sheet.getByRole('cell', { name: 'Inbox', exact: true })).toHaveCount(2);
      // The inbox is still under it, but nothing in it can be reached.
      await expect(page.getByText('This week in widgets').filter({ visible: true })).toHaveCount(1);
      await expect(inboxRows(page)).toHaveCount(2);

      await page.mouse.click(page.viewportSize()!.width - 4, 4);
      await query(page).toBe('');
      await expect(sheet).toHaveCount(0);
      await expect(inboxSearch(page)).toHaveValue('');
      await expect(inboxRows(page)).toHaveCount(19);
    });

    test('clear keeps editing, exit restores the previous filters and takes just one history entry', async ({ page }) => {
      await page.goto('/activity');
      await page.goto('/inbox?unread=1');
      const search = inboxSearch(page);
      await searchInbox(page, '1042');
      await param(page, 'q').toBe('1042');
      await page.getByRole('button', { name: 'Clear search' }).click();
      await expect(search).toBeFocused();
      await expect(search).toHaveValue('');
      await query(page).toBe('?unread=1');
      await search.fill('lunch');
      await search.press('Enter');
      await param(page, 'q').toBe('lunch');
      await page.getByRole('button', { name: 'Close search' }).click();
      await query(page).toBe('?unread=1');
      await expect(search).toHaveValue('');
      await page.goBack();
      await path(page).toBe('/activity');
    });

    test('Escape clears a selection first and Back never carries selected results into the inbox', async ({ page }) => {
      await page.goto('/inbox');
      await searchInbox(page, '1042');
      await expect(inboxRows(page)).toHaveCount(1);
      const select = page.getByRole('checkbox', { name: 'Select Your order has shipped' });
      await select.check();
      await page.keyboard.press('Escape');
      await expect(select).not.toBeChecked();
      await expect(inboxSearch(page)).toHaveValue('1042');
      await select.check();
      await page.goBack();
      await query(page).toBe('');
      await expect(select).not.toBeChecked();
      await expect(inboxSearch(page)).toHaveValue('');
    });

    test('a search by multiple senders names the way back and clears every sender together', async ({ page }) => {
      await page.goto('/inbox?from=ada@example.org,billing@utility.example.net');
      await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
      await reader(page).getByRole('button', { name: 'Back to search results' }).click();
      await expect(reader(page)).toHaveCount(0);
      await page.getByRole('button', { name: 'Filters, 2 on' }).click();
      await page.getByRole('button', { name: 'Clear all' }).click();
      await query(page).toBe('');
      await expect(inboxRows(page)).toHaveCount(19);
    });

    test('a bookmarked search exits in place and Escape cancels typing before it can search', async ({ page }) => {
      await page.goto('/activity');
      await page.goto('/inbox?q=1042');
      await expect(inboxRow(page, 'Your order has shipped')).toBeVisible();
      await page.getByRole('button', { name: 'Close search' }).click();
      await path(page).toBe('/inbox');
      await query(page).toBe('');
      await expect(inboxRows(page)).toHaveCount(19);
      const search = inboxSearch(page);
      await search.fill('1042');
      await search.press('Escape');
      await expect(search).toHaveValue('');
      await expect(inboxRows(page)).toHaveCount(19);
    });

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
      await expect(reader(page).getByRole('button', { name: 'Back to search results' })).toBeVisible();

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

    test('stays at the top of the list and of a message opened from it, where Enter leaves for what it found and Back returns', async ({ page }) => {
      await page.goto('/inbox');
      await expect(inboxRows(page)).toHaveCount(19);
      const search = inboxSearch(page);
      const box = await boxOf(search);
      await page.mouse.move(700, 500);
      await page.mouse.wheel(0, 200);
      await scrolled(page).toBe(200);
      await expect(search).toBeInViewport();

      // Typed in from down the list, it finds from the top, and closed puts the list back.
      await page.keyboard.press('/');
      await search.fill('utility');
      await search.press('Enter');
      await expect(inboxRows(page)).toHaveCount(1);
      await scrolled(page).toBe(0);
      await page.getByRole('button', { name: 'Close search' }).click();
      await expect(inboxRows(page)).toHaveCount(19);
      await scrolled(page).toBe(200);

      await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
      await expect(readerHeading(page, 'Your March bill')).toBeVisible();
      await scrolled(page).toBe(0);
      // Where the list had it.
      const over = await boxOf(search);
      expect([over.x, over.y, over.height]).toEqual([box.x, box.y, box.height]);
      // One frame with the rail: the search's strip from the top of the screen, and the reader's bar with no gap under it.
      const strip = page.getByRole('search').filter({ visible: true });
      const bar = page.locator('[data-reader-bar]');
      const [top, under, rail] = [await boxOf(strip), await boxOf(bar), await boxOf(page.getByRole('banner').filter({ visible: true }))];
      expect([top.x, top.y]).toEqual([rail.x + rail.width, 0]);
      expect([under.x, under.y, under.width]).toEqual([top.x, top.y + top.height, top.width]);

      await page.keyboard.press('/');
      await search.fill('widgets');
      // A press on what is dimmed leaves the search, and presses nothing under it.
      const archive = await boxOf(reader(page).getByRole('button', { name: 'Archive', exact: true }));
      await page.mouse.click(archive.x + archive.width / 2, archive.y + archive.height / 2);
      await expect(search).toHaveValue('');
      await expect(readerHeading(page, 'Your March bill')).toBeVisible();
      // The message has the focus again, so the keys that scroll it do.
      await expect(reader(page)).toBeFocused();
      await search.fill('widgets');
      await search.press('Enter');
      await expect(reader(page)).toHaveCount(0);
      await expect(inboxRows(page)).toHaveCount(2);

      await page.goBack();
      await expect(readerHeading(page, 'Your March bill')).toBeVisible();
      await expect(search).toHaveValue('');
      await page.goBack();
      await expect(inboxRows(page)).toHaveCount(19);
      await scrolled(page).toBe(200);

      // From a page with no search of its own, it is Inbox's; a sender picked from what it suggests is searched for at once.
      await page.goto('/sender/billing%40utility.example.net');
      await page.getByRole('row').filter({ hasText: 'Your March bill' }).getByText('Your March bill').filter({ visible: true }).click();
      await expect(readerHeading(page, 'Your March bill')).toBeVisible();
      await search.fill('ada');
      await page.getByRole('option', { name: /ada@example\.org/ }).click();
      await path(page).toBe('/inbox');
      await param(page, 'q').toBe('from:ada@example.org');
      await expect(inboxRow(page, 'Lunch on Thursday?')).toBeVisible();
    });

    test('Gmail’s operators narrow what it finds, and the words it found by are marked', async ({ page }) => {
      await page.goto('/inbox');
      await expect(inboxRows(page)).toHaveCount(19);

      await searchInbox(page, 'from:utility bill');
      await expect(inboxRows(page)).toHaveCount(1);
      await expect(inboxRow(page, 'Your March bill').locator('mark').filter({ visible: true })).toHaveText(['Utility', 'bill', 'bill']);

      await searchInbox(page, 'label:marketing');
      await expect(inboxRows(page)).toHaveCount(1);
      await expect(inboxRow(page, 'Winter sale starts now')).toBeVisible();

      await searchInbox(page, 'has:attachment');
      await expect(inboxRows(page)).toHaveCount(1);
      await expect(inboxRow(page, 'Notes from the review')).toBeVisible();

      await searchInbox(page, '"half off" -winter');
      await expect(page.getByText('No results in all mail')).toBeVisible();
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
      await page.getByRole('button', { name: 'Clear search' }).click();
      await expect(page.getByRole('option', { name: 'from:billing@utility.example.net' })).toBeVisible();
    });

    test('suggests whom the last words name, in place of those words, and who only sends in bulk', async ({ page }) => {
      await page.goto('/inbox');
      const search = inboxSearch(page);
      await search.fill('lunch ada lov');
      await page.getByRole('option', { name: /Ada Lovelace/ }).click();
      await expect(search).toHaveValue('lunch from:ada@example.org ');
      await search.fill('to:grace hop');
      await page.getByRole('option', { name: /Grace Hopper/ }).click();
      await expect(search).toHaveValue('to:grace@example.net ');
      await search.fill('store');
      await expect(page.getByRole('option', { name: /sale@store\.example\.com/ })).toBeVisible();
    });

    test('slow suggestions cannot offer a sender from the last word', async ({ page }) => {
      await page.goto('/inbox');
      const search = inboxSearch(page);
      await search.fill('utility');
      const utility = page.getByRole('option', { name: /billing@utility/ });
      await expect(utility).toBeVisible();
      const pending = Promise.withResolvers<void>();
      await page.route('**/api/mail/addresses**', async (route) => {
        await pending.promise;
        await route.continue();
      });
      try {
        const asked = page.waitForRequest('**/api/mail/addresses**');
        await search.fill('ada');
        await asked;
        await expect(utility).toHaveCount(0);
      } finally {
        pending.resolve();
      }
      await expect(page.getByRole('option', { name: /Ada Lovelace/ })).toBeVisible();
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
        // In the results: a click held on the inbox's row waits forever once the results hide it.
        await page.getByRole('region', { name: 'Search results' }).getByRole('row').filter({ hasText: 'Your March bill' }).click();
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
