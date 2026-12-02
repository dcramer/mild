import type { Page } from '@playwright/test';
import { expect, test, PHONE } from './fixture.ts';
import { path, query } from './wait.ts';
import { forReviewLink, inboxLink, phoneMenu, sections, SENDER } from './navigation.ts';
import { reader, readerHeading } from './reader.ts';
import { inboxRow } from './inbox.ts';
import { settings } from './settings.ts';

const labelPanel = (page: Page) => page.getByRole('dialog', { name: 'Marketing', exact: true });

/** A section in the rail under a layer, by its path: out of the accessibility tree, nameless, while the layer is open. */
const dimmedSection = (page: Page, to: string) => page.locator(`nav[aria-label="Sections"] a[href="/${to}"]`).filter({ visible: true });

// A section's link goes to the top of that section from anywhere under it: a message open over it, a search, an item open.
test.describe('A section, pressed from under itself', () => {
  test('For review closes the message open over it', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('cell', { name: 'Lunch on Thursday?' }).click();
    await expect(readerHeading(page, 'Lunch on Thursday?')).toBeVisible();
    await forReviewLink(page).click();
    await expect(reader(page)).toHaveCount(0);
    await query(page).toBe('');
    await expect(page.getByRole('heading', { name: 'For review', level: 1 })).toBeVisible();
  });

  // The panel dims the rail, and takes the press: it closes, and the section is gone to after.
  test('Labels closes the label open over it, and Contacts goes there past it', async ({ page }) => {
    await page.goto('/labels/marketing');
    await expect(labelPanel(page)).toBeVisible();
    await dimmedSection(page, 'labels').click({ force: true });
    await path(page).toBe('/labels');
    await expect(labelPanel(page)).toHaveCount(0);

    await page.goto('/labels/marketing');
    await expect(labelPanel(page)).toBeVisible();
    await dimmedSection(page, 'contacts').click({ force: true });
    await path(page).toBe('/contacts');
    await expect(page.getByRole('heading', { name: 'Contacts', level: 1 })).toBeVisible();
  });

  test('For review closes Settings and the message under it', async ({ page }) => {
    await page.goto('/?settings=1&message=m6');
    await expect(settings(page)).toBeVisible();
    await dimmedSection(page, '').click({ force: true });
    await expect(settings(page)).toHaveCount(0);
    await expect(reader(page)).toHaveCount(0);
    await query(page).toBe('');
  });

  test('Contacts leaves a sender’s page', async ({ page }) => {
    await page.goto(SENDER);
    await sections(page).getByRole('link', { name: 'Contacts' }).click();
    await path(page).toBe('/contacts');
    await expect(page.getByRole('heading', { name: 'Contacts', level: 1 })).toBeVisible();
  });

  test.describe('with Inbox on', () => {
    test.use({ variant: 'inbox' });

    test('Inbox closes the conversation open over it, and drops a search', async ({ page }) => {
      await page.goto('/inbox');
      await inboxRow(page, 'Lunch on Thursday?').getByText('Ada Lovelace').filter({ visible: true }).click();
      await expect(readerHeading(page, 'Lunch on Thursday?')).toBeVisible();
      await inboxLink(page).click();
      await expect(reader(page)).toHaveCount(0);
      await query(page).toBe('');
      await expect(inboxRow(page, 'Lunch on Thursday?')).toBeVisible();

      await page.goto('/inbox?q=1042');
      await expect(page.getByRole('searchbox', { name: 'Search mail' })).toHaveValue('1042');
      await inboxLink(page).click();
      await query(page).toBe('');
      await expect(page.getByRole('searchbox', { name: 'Search mail' })).toHaveValue('');
      await expect(inboxRow(page, 'Lunch on Thursday?')).toBeVisible();
    });
  });

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE });

    test('the menu’s For review drops a search', async ({ page }) => {
      await page.goto('/?q=lunch');
      await page.getByRole('button', { name: 'Menu' }).click();
      await sections(phoneMenu(page))
        .getByRole('link', { name: /^For review/ })
        .click();
      await expect(phoneMenu(page)).toHaveCount(0);
      await query(page).toBe('');
    });

    test('the bar’s Contacts drops a search', async ({ page }) => {
      await page.goto('/contacts?q=ada');
      await expect(page.getByRole('searchbox').filter({ visible: true })).toHaveValue('ada');
      await sections(page).filter({ visible: true }).getByRole('link', { name: 'Contacts' }).click();
      await query(page).toBe('');
      await expect(page.getByRole('searchbox').filter({ visible: true })).toHaveValue('');
    });
  });
});
