import type { Locator, Page } from '@playwright/test';
import { expect, test, PHONE } from './fixture.ts';
import { boxOf, path, scrolled, sideScroll } from './wait.ts';
import { addressed, reader } from './reader.ts';
import { phoneMenu, sections } from './navigation.ts';
import { toast } from './toast.ts';
import { forward, patchJson } from './network.ts';
import { ME } from './mailboxes.ts';

/** The phone's top bar. */
const bar = (page: Page) => page.getByRole('banner');
/** Inbox's conversations, by when each came: the only rows with a time in them. */
const conversations = (page: Page) => page.getByRole('row').filter({ hasText: /\d:\d\d [AP]M/ });

/** What `lengthened` puts in front of a sender's domain: a list's sending host, with nowhere to break a line. */
const LONG = 'em7731.bounces.notifications-mailer.';
const MINE = new Set([ME, 'me@work.example.org', 'example.org', 'work.example.org']);

/** `json` with every sender's address and domain as long as a mailing list's (a bounce address, a sending host); the account's own are left. */
function lengthened(json: unknown): unknown {
  if (Array.isArray(json)) return json.map(lengthened);
  if (typeof json === 'object' && json !== null) return Object.fromEntries(Object.entries(json).map(([k, v]) => [k, lengthened(v)]));
  if (typeof json !== 'string' || MINE.has(json)) return json;
  const address = /^([^\s@/]+)@([a-z0-9.-]+\.[a-z]+)$/.exec(json);
  if (address) return `${address[1]}+bounce-2f8a91c04e6b7d35a1c9e2f0b84d6a7e@${LONG}${address[2]}`;
  return /^[a-z0-9-]+(\.[a-z0-9-]+)*\.(com|org|net)$/.test(json) ? `${LONG}${json}` : json;
}

/** How many of `rows` are wholly on the first screen. */
async function onFirstScreen(rows: Locator) {
  let whole = 0;
  for (const row of await rows.all()) {
    const box = await boxOf(row);
    if (box.y >= 0 && box.y + box.height <= PHONE.height) whole += 1;
  }
  return whole;
}

test.describe('On a phone', () => {
  test.use({ variant: 'inbox', viewport: PHONE });

  test("Inbox's first screen holds seven conversations or more, under a bar that is its search", async ({ page }) => {
    await page.goto('/inbox');
    await expect(conversations(page).first()).toBeVisible();
    expect(await onFirstScreen(conversations(page))).toBeGreaterThanOrEqual(7);
    await sideScroll(page).toBe(0);

    const search = bar(page).getByRole('combobox', { name: 'Search mail' });
    await expect(bar(page).getByRole('button', { name: 'Menu' })).toBeVisible();
    await search.fill('1042');
    await expect(conversations(page)).toHaveCount(1);
    await expect(conversations(page)).toContainText('Your order has shipped');
    await bar(page).getByRole('button', { name: 'Back' }).click();
  });

  test('pressing the search makes it a screen of its own, Filters opens on request, and Back leaves it', async ({ page }) => {
    await page.goto('/inbox');
    await expect(conversations(page).first()).toBeVisible();
    const search = bar(page).getByRole('combobox', { name: 'Search mail' });
    const leave = bar(page).getByRole('button', { name: 'Back' });
    const filters = page.getByRole('complementary', { name: 'Filters' });
    const suggestion = page.getByRole('row').filter({ hasText: 'Keep Receipts from' });
    await expect(suggestion).toBeVisible();

    await search.click();
    await expect(leave).toBeVisible();
    await expect(bar(page).getByRole('button', { name: 'Menu' })).toBeHidden();
    await expect(filters).toHaveCount(0);
    await search.click();
    await expect(filters).toHaveCount(0);
    await bar(page).getByRole('button', { name: 'Filters' }).click();
    await expect(filters.getByRole('group', { name: 'Label' })).toBeVisible();
    // Nothing else of the page around it.
    await expect(page.getByRole('radiogroup', { name: 'Show' })).toBeHidden();
    await expect(sections(page)).toBeHidden();
    await expect(page.getByRole('button', { name: 'Compose' })).toBeHidden();
    await expect(suggestion).toBeHidden();

    await search.fill('1042');
    await expect(filters).toHaveCount(0);
    await expect(conversations(page)).toHaveCount(1);
    await leave.click();
    await expect(search).toHaveValue('');
    await expect(bar(page).getByRole('button', { name: 'Menu' })).toBeVisible();
    await expect(sections(page)).toBeVisible();
    await expect(suggestion).toBeVisible();

    // The browser's Back leaves it as well, and stays on Inbox.
    await search.click();
    await expect(leave).toBeVisible();
    await page.goBack();
    await expect(bar(page).getByRole('button', { name: 'Menu' })).toBeVisible();
    await path(page).toBe('/inbox');
  });

  test('the search opens from its top however far down the list was, and leaving it puts the list back there', async ({ page }) => {
    await page.goto('/inbox');
    await expect(conversations(page).first()).toBeVisible();
    await page.mouse.move(PHONE.width / 2, PHONE.height / 2);
    await page.mouse.wheel(0, 400);
    // Back up a little, which brings the bar back. Pressed once it is all the way back, as a finger would: half in, the
    // click would scroll the list to show it first.
    await page.mouse.wheel(0, -50);
    await scrolled(page).toBe(350);
    await expect.poll(async () => (await boxOf(bar(page))).y).toBe(0);
    const search = bar(page).getByRole('combobox', { name: 'Search mail' });
    await search.click();
    await scrolled(page).toBe(0);
    await search.fill('widgets');
    const first = await boxOf(conversations(page).first());
    const top = await boxOf(bar(page));
    expect(first.y).toBeGreaterThanOrEqual(top.y + top.height);
    await bar(page).getByRole('button', { name: 'Back' }).click();
    await expect(sections(page)).toBeVisible();
    await scrolled(page).toBe(350);
  });

  test('the bar goes as the page scrolls down and comes back as it scrolls up, and the day stays under it', async ({ page }) => {
    await page.goto('/inbox');
    await expect(conversations(page).first()).toBeVisible();
    const today = page.getByRole('columnheader', { name: 'Today' });

    await page.mouse.wheel(0, 500);
    await expect
      .poll(async () => {
        const box = await boxOf(bar(page));
        return box.y + box.height;
      })
      .toBeLessThanOrEqual(0);
    await expect.poll(async () => (await boxOf(today)).y).toBe(0);

    await page.mouse.wheel(0, -100);
    await expect.poll(async () => (await boxOf(bar(page))).y).toBe(0);
    const height = (await boxOf(bar(page))).height;
    await expect.poll(async () => (await boxOf(today)).y).toBe(height);
  });

  test('no screen scrolls sideways, even with addresses and domains as long as a mailing list sends', async ({ page }) => {
    await page.route('**/api/**', async (route) => {
      const response = await forward(route);
      if (!(response.headers()['content-type'] ?? '').includes('json')) return route.fulfill({ response });
      await route.fulfill({ response, json: lengthened(await response.json()) });
    });
    const screens = [
      '/',
      '/inbox',
      '/rules',
      '/sender/deals%40promo.example.com',
      '/domain/promo.example.com',
      '/inbox?message=m4&account=me%40example.org',
      '/?message=m8&account=me%40example.org',
    ];
    for (const screen of screens)
      await test.step(screen, async () => {
        await page.goto(screen);
        await expect(page.getByText(LONG).filter({ visible: true }).first()).toBeVisible();
        await sideScroll(page).toBe(0);
      });
  });

  test("the current section's fill covers its whole cell, the icon and its name, as a press does, and every cell is as wide", async ({ page }) => {
    await page.goto('/inbox');
    const cells = sections(page).locator('> *');
    const here = sections(page).getByRole('link', { name: 'Inbox' });
    const [cell, fill] = [await boxOf(here), await boxOf(here.locator('> span').first())];
    expect(fill.width).toBeGreaterThan(cell.width - 10);
    expect(fill.height).toBeGreaterThan(cell.height - 10);
    const widths = await Promise.all((await cells.all()).map(async (each) => Math.round((await boxOf(each)).width)));
    expect(new Set(widths).size).toBe(1);
  });

  // iOS can leave the visible area short after its keyboard closes, and then draws what is fixed over a scrolled document
  // too high: the tab bar mid-screen, taps going to the wrong thing. Over a document that never scrolls, it does not.
  test('the list scrolls in a box of its own and the page never does, with the sections at the foot of the screen', async ({ page }) => {
    await page.goto('/inbox');
    await expect(conversations(page).first()).toBeVisible();
    await page.mouse.wheel(0, 400);
    await scrolled(page).toBeGreaterThan(0);
    expect(await page.evaluate<number>('scrollY')).toBe(0);
    const tabs = await boxOf(sections(page));
    expect(tabs.y + tabs.height).toBe(PHONE.height);
  });

  test('Back to a screen returns to where it was; going to one any other way starts at its top, as pressing the section already open does', async ({
    page,
  }) => {
    await page.goto('/contacts');
    const people = page
      .getByRole('main')
      .getByRole('row')
      .filter({ has: page.getByRole('cell') });
    await expect(people.first()).toBeVisible();
    await page.mouse.move(PHONE.width / 2, PHONE.height / 2);
    await page.mouse.wheel(0, 200);
    await scrolled(page).toBe(200);
    // One on the screen: one above it would be scrolled back to.
    await people.nth(6).click();
    await path(page).toMatch(/^\/sender\//);
    await scrolled(page).toBe(0);
    await page.goBack();
    await path(page).toBe('/contacts');
    await scrolled(page).toBe(200);
    await sections(page).getByRole('link', { name: 'Contacts' }).click();
    await scrolled(page).toBe(0);
  });

  test('a phone on its side keeps the layout of a phone', async ({ page }) => {
    await page.setViewportSize({ width: PHONE.height, height: PHONE.width });
    await page.goto('/inbox');
    await expect(bar(page).getByRole('combobox', { name: 'Search mail' })).toBeVisible();
    // The tab bar's: the rail is not drawn.
    await expect(sections(page)).toHaveCount(1);
    await expect(sections(page).getByRole('link', { name: 'Inbox' })).toHaveAttribute('aria-current', 'page');
    await sideScroll(page).toBe(0);
  });

  test('a conversation opens with no bar above it, its subject at reading size, its text on the first screen and the account as me', async ({ page }) => {
    // Sent to the account and someone else, so who it went to is said.
    await patchJson(page, '**/api/message?*', (detail) => ({
      ...detail,
      to: [
        { address: ME, name: null },
        { address: 'grace@example.net', name: null },
      ],
    }));
    await page.goto('/inbox');
    await conversations(page).filter({ hasText: 'Your March bill' }).click();
    const open = reader(page);
    const subject = open.getByRole('heading', { name: 'Your March bill', level: 1 });
    await expect(subject).toHaveCSS('font-size', '17px');
    await expect(bar(page)).toHaveCount(0);
    // Each head says when, short: no year this year.
    await expect(open.locator('header time').first()).toHaveText(/^([A-Z][a-z]{2} \d{1,2}, )?\d{1,2}:\d\d [AP]M$/);
    await expect(addressed(open, 'To').first()).toHaveText(`${ME}, grace@example.net`);

    // Measured once the conversation is drawn: the text of its first message.
    const text = open.getByRole('article').first().getByText('Your bill is ready.');
    const box = await boxOf(text);
    expect(box.y + box.height).toBeLessThan(PHONE.height / 2);
  });

  test('archiving from the reader goes back to the list, and says so in one line, what was done and Undo, flush on the sections at the bottom', async ({
    page,
  }) => {
    await page.goto('/inbox');
    await conversations(page).filter({ hasText: 'Your March bill' }).click();
    await reader(page).getByRole('button', { name: 'Archive', exact: true }).click();
    await expect(reader(page)).toHaveCount(0);
    const said = toast(page, 'Your March bill');
    await expect(said).toBeVisible();
    await expect(said).toContainText('Archived');
    const box = await boxOf(said);
    // One line, the width of the screen, lying on the sections rather than floating over the list.
    expect(box.height).toBeLessThan(56);
    expect(box.width).toBe(PHONE.width);
    expect(Math.abs((await boxOf(sections(page).filter({ visible: true }))).y - (box.y + box.height))).toBeLessThanOrEqual(2);
    // What was done leads it: the subject is for a screen reader, the conversation that just left being the context.
    expect((await boxOf(said.getByText('Archived'))).x - box.x).toBeLessThan(48);
  });
});

// With Inbox off, so For review, which says Mild is off, is what the page opens on: with it on, the page goes on to Inbox.
/** Counts the page's view transitions in `window.moved`: the reader's slide on a phone. */
const COUNT_MOVES = `window.moved = 0;
const start = document.startViewTransition.bind(document);
document.startViewTransition = (update) => (window.moved++, start(update));`;

/** Makes each change and then fails its movement, as Safari does when the change took too long. */
const GIVE_UP_MOVES = `document.startViewTransition = (update) => {
  const finished = Promise.resolve(update()).then(() => {
    window.gaveUp = true;
    throw new DOMException('View transition update callback timed out.', 'TimeoutError');
  });
  return { ready: finished.then(() => {}), finished };
};`;

test.describe('The reader’s slide', () => {
  test.use({ variant: 'inbox' });

  for (const [where, viewport, reducedMotion, moves] of [
    ['on a phone, slides in over the list and out on Back', PHONE, 'no-preference', 2],
    ['on a phone that asks for less motion, does not move', PHONE, 'reduce', 0],
    ['on a computer, does not move', { width: 1280, height: 800 }, 'no-preference', 0],
  ] as const)
    test(where, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.emulateMedia({ reducedMotion });
      await page.addInitScript(COUNT_MOVES);
      await page.goto('/inbox');
      await conversations(page).filter({ hasText: 'Lunch on Thursday?' }).click();
      await expect(reader(page).getByText('Are you free for lunch on Thursday?')).toBeVisible();
      await reader(page).getByRole('button', { name: 'Back' }).first().click();
      await expect(reader(page)).toHaveCount(0);
      await expect(conversations(page).filter({ hasText: 'Lunch on Thursday?' })).toBeVisible();
      expect(await page.evaluate('window.moved')).toBe(moves);
    });

  test('one the browser gives up still opens the message, and is no error', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.addInitScript(GIVE_UP_MOVES);
    await page.goto('/inbox');
    await conversations(page).filter({ hasText: 'Lunch on Thursday?' }).click();
    await expect(reader(page).getByText('Are you free for lunch on Thursday?')).toBeVisible();
    await expect.poll(() => page.evaluate('window.gaveUp && !document.documentElement.dataset.motion')).toBe(true);
  });
});

test.describe('On a phone, with Inbox off', () => {
  test.use({ viewport: PHONE });

  test("Mild's line is in the menu and on Activity, and Mild is off is said in full", async ({ page }) => {
    await page.goto('/');
    await expect(page.getByText('Nothing here has been done in Gmail.', { exact: false })).toBeVisible();
    await expect(bar(page).getByRole('link', { name: /30D$/ })).toHaveCount(0);
    await bar(page).getByRole('button', { name: 'Menu' }).click();
    await expect(phoneMenu(page).getByRole('link', { name: /30D$/ })).toBeVisible();
    await page.keyboard.press('Escape');

    await page.goto('/activity');
    await expect(page.getByRole('link', { name: /30D$/ }).filter({ visible: true })).toBeVisible();
  });
});
