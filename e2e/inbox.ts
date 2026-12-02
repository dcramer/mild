import type { Page } from '@playwright/test';

/** Inbox's search, which looks through all the mail Mild keeps. */
export const inboxSearch = (page: Page) => page.getByRole('combobox', { name: 'Search mail' }).filter({ visible: true });

/** Search Inbox for `words`, and leave the box: what it suggests hides the list from all but the eye while it is open. */
export async function searchInbox(page: Page, words: string) {
  await inboxSearch(page).fill(words);
  await inboxSearch(page).blur();
}

/** Inbox's rows, each a conversation with a check to select it. Not on a phone, which has no checks. */
export const inboxRows = (page: Page) => page.getByRole('row').filter({ has: page.getByRole('checkbox', { name: /^Select / }) });

/** The conversation in Inbox whose newest subject this is. */
export const inboxRow = (page: Page, subject: string) =>
  page.getByRole('row').filter({ has: page.getByRole('checkbox', { name: `Select ${subject}`, exact: true }) });

/** A rule Mild proposes, as a row at the top of Inbox, by its words. */
export const proposedRule = (page: Page, words: string) =>
  page
    .getByRole('row')
    .filter({ hasText: words })
    .filter({ hasNot: page.getByRole('checkbox') });
