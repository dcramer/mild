import type { Page } from '@playwright/test';
import { expect, test, PHONE } from './fixture.ts';
import { composer, recipients, sendNow } from './composer.ts';
import { inboxRow, inboxRows } from './inbox.ts';
import { inboxLink, phoneMenu, sections } from './navigation.ts';
import { back, reader, readerHeading } from './reader.ts';
import { dismiss, toast } from './toast.ts';
import { ME } from './mailboxes.ts';
import { path, pointAt } from './wait.ts';

/** A conversation in Archive, Sent or Spam, or a draft, by its subject. */
const folderRow = (page: Page, subject: string) => page.getByRole('row').filter({ hasText: subject });

test.describe('with Inbox on', () => {
  test.use({ variant: 'inbox' });

  test('Sent, Drafts, Archive and Spam are in the rail and list what was sent, what was begun, what left the inbox and what was marked spam', async ({
    page,
  }) => {
    await page.goto('/inbox');
    await expect(inboxRows(page).first()).toBeVisible();

    await pointAt(inboxRow(page, 'This week in widgets'));
    await inboxRow(page, 'This week in widgets').getByRole('button', { name: 'Archive' }).click();
    await dismiss(page, 'This week in widgets');
    await pointAt(inboxRow(page, 'Winter sale starts now'));
    await inboxRow(page, 'Winter sale starts now').getByRole('button', { name: 'Spam' }).click();
    await dismiss(page, 'Winter sale starts now');

    await page.getByRole('button', { name: 'Compose' }).click();
    const writing = composer(page, 'New message');
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Gutters');
    await writing.getByRole('textbox', { name: 'Message' }).fill('Friday works.');
    await writing.getByRole('button', { name: /^Send/ }).click();
    await sendNow(page, 'Gutters');
    await page.getByRole('button', { name: 'Compose' }).click();
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Roof');
    await writing.getByRole('button', { name: 'Close' }).click();
    // Closing goes back past the composer's entry in history: a press before that lands is undone by it.
    await expect(writing).toHaveCount(0);

    await sections(page).getByRole('link', { name: 'Archive' }).click();
    await path(page).toBe('/archive');
    await expect(page.getByRole('heading', { name: 'Archive', level: 1 })).toBeVisible();
    await expect(folderRow(page, 'This week in widgets')).toBeVisible();
    await expect(folderRow(page, 'Winter sale starts now')).toHaveCount(0);
    // Only what is in the inbox is pressed on: a row here opens, and has no check or presses.
    await expect(page.getByRole('checkbox')).toHaveCount(0);
    await folderRow(page, 'This week in widgets').click();
    await expect(readerHeading(page, 'This week in widgets')).toBeVisible();
    await expect(back(page)).toHaveAccessibleName(/Archive/);
    await back(page).click();
    await expect(reader(page)).toHaveCount(0);

    await sections(page).getByRole('link', { name: 'Spam' }).click();
    await path(page).toBe('/spam');
    await expect(folderRow(page, 'Winter sale starts now')).toBeVisible();
    await expect(folderRow(page, 'This week in widgets')).toHaveCount(0);

    await sections(page).getByRole('link', { name: 'Sent' }).click();
    await path(page).toBe('/sent');
    await expect(folderRow(page, 'Gutters')).toBeVisible();
    await page.getByRole('searchbox', { name: 'Search sent' }).fill('nothing like it');
    await expect(page.getByText('No mail matches.')).toBeVisible();

    await sections(page).getByRole('link', { name: 'Drafts' }).click();
    await path(page).toBe('/drafts');
    await folderRow(page, 'Roof').click();
    await expect(writing.getByRole('textbox', { name: 'Subject' })).toHaveValue('Roof');
    await writing.getByRole('button', { name: 'Close' }).click();
    await expect(writing).toHaveCount(0);

    await inboxLink(page).click();
    await path(page).toBe('/inbox');
  });

  test('Mute archives the conversation with Undo, from the reader or what is selected, and Archive’s reader unmutes it', async ({ page, sift }) => {
    await page.goto('/inbox');
    const widgets = inboxRow(page, 'This week in widgets');
    const id = (await widgets.getAttribute('data-holds'))!.split('/')[1]!;
    await widgets.getByRole('cell').nth(2).click();
    await expect(readerHeading(page, 'This week in widgets')).toBeVisible();
    await expect(reader(page).getByRole('button', { name: 'Mute', exact: true })).toBeEnabled();
    await page.keyboard.press('Shift+M');
    await expect(reader(page)).toHaveCount(0);
    await expect(toast(page, 'This week in widgets')).toContainText('Muted');
    await toast(page, 'This week in widgets').getByRole('button', { name: /^Undo/ }).click();
    await expect(widgets).toBeVisible();

    await widgets.getByRole('checkbox').check();
    const bar = page.getByRole('toolbar', { name: 'Selected rows' });
    await bar.getByRole('button', { name: 'More' }).click();
    await page.getByRole('menuitem', { name: 'Mute' }).click();
    await expect(widgets).toHaveCount(0);
    await dismiss(page, 'This week in widgets');
    await expect.poll(() => sift.google().mailbox(ME).labelsOf(id)).not.toContain('INBOX');

    await sections(page).getByRole('link', { name: 'Archive' }).click();
    await folderRow(page, 'This week in widgets').click();
    await expect(readerHeading(page, 'This week in widgets')).toBeVisible();
    await reader(page).getByRole('button', { name: 'Unmute' }).click();
    await expect(toast(page, 'Unmuted')).toBeVisible();
    await expect(reader(page).getByRole('button', { name: 'Mute', exact: true })).toBeVisible();
    await expect(readerHeading(page, 'This week in widgets')).toBeVisible();
  });

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE });

    test('they are in the menu, not the tab bar, and the bar names a page with no search', async ({ page }) => {
      await page.goto('/inbox');
      const bar = sections(page).filter({ visible: true });
      await expect(bar.getByRole('link', { name: 'Inbox' })).toBeVisible();
      await expect(bar.getByRole('link', { name: 'Archive' })).toHaveCount(0);
      await expect(bar.getByRole('link', { name: 'Drafts' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Menu' }).click();
      await sections(phoneMenu(page)).getByRole('link', { name: 'Archive' }).click();
      await path(page).toBe('/archive');
      await expect(page.getByText('Nothing is archived.')).toBeVisible();
      await page.getByRole('button', { name: 'Menu', exact: true }).click();
      await sections(phoneMenu(page)).getByRole('link', { name: 'Drafts' }).click();
      await path(page).toBe('/drafts');
      await expect(page.getByText('No drafts.')).toBeVisible();
      // Archive's search, kept hidden with the page left, leaves the bar to name this one.
      await expect(page.getByRole('banner').getByText('Drafts', { exact: true })).toBeVisible();
    });
  });
});

test('with Inbox off they are not sections, and each says what turning it on gives', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('heading', { name: 'For review', level: 1 })).toBeVisible();
  await expect(sections(page).getByRole('link', { name: 'Archive' })).toHaveCount(0);
  await page.goto('/sent');
  await expect(page.getByText('Inbox is off')).toBeVisible();
});
