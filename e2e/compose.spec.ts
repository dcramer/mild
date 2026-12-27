import type { Page } from '@playwright/test';
import { expect, test, PHONE } from './fixture.ts';
import { boxOf, param, path, sideScroll } from './wait.ts';
import { back, readerHeading, reader } from './reader.ts';
import { reviewRows } from './review.ts';
import { dismiss, failureToast, toast, toasts } from './toast.ts';
import { composer, openArchived, readSent, sendNow, recipients } from './composer.ts';
import { WORK, switchMailbox, ME } from './mailboxes.ts';
import { inboxRow, inboxRows } from './inbox.ts';
import { sections } from './navigation.ts';
import { patchJson } from './network.ts';

async function anotherDevice(page: Page) {
  await page.evaluate(`localStorage.clear(), Promise.all(['sift-device', 'sift-copy'].map((name) => new Promise((done) => {
        const deleting = indexedDB.deleteDatabase(name);
        deleting.onsuccess = deleting.onerror = done;
      })))`);
}

const compose = (page: Page) => page.getByRole('button', { name: /Compose/ });
/** Ada's lunch, archived and opened from Archive, where an answer is only sent and the reader stays on it. */
async function lunchArchived(page: Page, sift: { google: () => { mailbox: (address: string) => { labelsOf: (id: string) => string[] } } }) {
  await page.goto('/inbox');
  await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
  await reader(page).getByRole('button', { name: 'Archive' }).first().click();
  await dismiss(page, 'Lunch on Thursday?');
  await expect.poll(() => sift.google().mailbox(ME).labelsOf('m6')).not.toContain('INBOX');
  await openArchived(page, 'Lunch on Thursday?');
}
/** The page's ink, and its faint ink (`--foreground`, `--supporting`). */
const INK = 'rgb(243, 241, 235)';
const FAINT = 'rgb(180, 178, 169)';

test.describe('with Inbox on', () => {
  test.use({ variant: 'inbox' });

  test('C writes a new message, each address a chip once it is typed, and Ctrl+Enter sends it from the chosen address, signed as Gmail signs it', async ({
    page,
    sift,
  }) => {
    await page.goto('/inbox');
    // Its key is bound once the page has loaded.
    await expect(inboxRows(page).first()).toBeVisible();
    // C works with no keycap drawn: the rail is not a list worked through.
    await expect(compose(page)).toHaveAccessibleName('Compose');
    await page.keyboard.press('c');
    const writing = composer(page, 'New message');
    const to = recipients(writing, 'To');
    await expect(to.input).toBeFocused();
    await expect(writing.getByRole('combobox', { name: 'From' })).toContainText(ME);

    await page.keyboard.type('ada@example.org, nope');
    await expect(to.chip('ada@example.org')).toBeVisible();
    // Still being typed.
    await expect(to.input).toHaveValue('nope');
    await expect(writing.getByText('“nope” is not an address.')).toHaveCount(0);
    await writing.getByRole('textbox', { name: 'Subject' }).click();
    await expect(writing.getByText('“nope” is not an address.')).toBeVisible();
    await expect(writing.getByRole('button', { name: /^Send/ })).toBeDisabled();

    // Pressed, a wrong one is typed again.
    await to.chip('nope, not an address').getByRole('button', { name: 'nope', exact: true }).click();
    await expect(to.input).toHaveValue('nope');
    await to.input.fill('Ada Lovelace <ada@example.org>');
    await page.keyboard.press('Enter');
    // The same address once.
    await expect(to.chips).toHaveCount(1);
    await page.keyboard.press('Backspace');
    await page.keyboard.press('Backspace');
    await expect(to.chips).toHaveCount(0);
    await page.keyboard.type('Ada <ada@example.org>');
    await page.keyboard.press('Tab');
    await expect(to.chip('Ada <ada@example.org>')).toBeVisible();

    await writing.getByRole('button', { name: 'Cc', exact: true }).click();
    await expect(recipients(writing, 'Cc').input).toBeFocused();
    await page.keyboard.type('grace@example.net');
    // Left with Grace suggested, it is a chip all the same.
    await expect(page.getByRole('option', { name: /Grace Hopper/ })).toBeVisible();
    await writing.getByRole('button', { name: 'Bcc', exact: true, includeHidden: true }).click();
    await expect(recipients(writing, 'Cc').chip('grace@example.net')).toBeVisible();
    await expect(recipients(writing, 'Bcc').input).toBeFocused();
    // Left unfinished as Send is pressed, it goes all the same.
    await page.keyboard.type('bo@example.com');
    await writing.getByRole('combobox', { name: 'From' }).click();
    await page.getByRole('option', { name: 'me+lists@example.org' }).click();
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Lunch');
    await writing.getByRole('textbox', { name: 'Message' }).fill('See you at noon.\nBring the plans.');
    await page.keyboard.press('Control+Enter');

    await sendNow(page, 'Lunch');
    await expect(writing).toHaveCount(0);
    await param(page, 'compose').toBeNull();
    const [sent, ...more] = sift.sent();
    expect(more).toEqual([]);
    expect(sent!.mailbox).toBe(ME);
    const { headers, text } = readSent(sent!.raw);
    expect(headers).toMatchObject({
      From: 'me+lists@example.org',
      To: '"Ada" <ada@example.org>',
      Cc: 'grace@example.net',
      Bcc: 'bo@example.com',
      Subject: 'Lunch',
    });
    // Under it, the signature of the address it is from, which Gmail keeps for it.
    expect(text).toBe('See you at noon.\r\nBring the plans.\r\n\r\n-- \r\nMe\r\nLists, example.org');

    // Sent, it is not kept as a draft.
    await compose(page).click();
    await expect(recipients(composer(page, 'New message'), 'To').chips).toHaveCount(0);
  });

  test('Send holds the mail while its toast is up: Undo opens the draft again, and left alone it goes', async ({ page, sift }) => {
    await page.clock.install();
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Lunch');
    await writing.getByRole('textbox', { name: 'Message' }).fill('See you at noon.');
    await writing.getByRole('button', { name: /^Send/ }).click();
    await expect(writing).toHaveCount(0);
    await toast(page, 'Lunch').getByRole('button', { name: /^Undo/ }).click();
    await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('See you at noon.');
    await expect(recipients(writing, 'To').chip('ada@example.org')).toBeVisible();
    expect(sift.sent()).toEqual([]);

    await writing.getByRole('button', { name: /^Send/ }).click();
    await expect(toast(page, 'Lunch')).toContainText('Sending');
    // The toast is low on the screen, and one pointed at waits.
    await page.mouse.move(0, 0);
    await page.clock.runFor(8000);
    await page.clock.resume();
    await expect(toast(page, 'Lunch')).toContainText('Sent');
    expect(sift.sent()).toHaveLength(1);
  });

  test('Send asks first about mail with no subject, or that mentions a file with none attached', async ({ page, sift }) => {
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Message' }).fill('The plans are attached.');
    const sendIt = writing.getByRole('button', { name: /^Send/ });
    await sendIt.click();
    const asked = writing.getByRole('group', { name: 'Send without a subject?' });
    await expect(asked.getByRole('button', { name: 'Send' })).toBeFocused();
    await asked.getByRole('button', { name: 'Cancel' }).click();
    await expect(sendIt).toBeVisible();

    await writing.getByRole('textbox', { name: 'Subject' }).fill('Plans');
    await page.keyboard.press('Control+Enter');
    const file = writing.getByRole('group', { name: 'You mention a file, but none is attached. Send anyway?' });
    await expect(file.getByRole('button', { name: 'Send' })).toBeFocused();
    await page.keyboard.press('Escape');
    await expect(file).toHaveCount(0);
    await expect(writing).toBeVisible();
    // Each question in turn, the subject's first.
    await writing.getByRole('textbox', { name: 'Subject' }).fill('');
    await page.keyboard.press('Control+Enter');
    await expect(asked.getByRole('button', { name: 'Send' })).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(file.getByRole('button', { name: 'Send' })).toBeFocused();
    await page.keyboard.press('Enter');
    await sendNow(page, 'To ada@example.org');
    expect(sift.sent()).toHaveLength(1);
  });

  test('as an address is typed it suggests whom the person knows, by any word of their name, and a pick is a chip', async ({ page }) => {
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    const to = recipients(writing, 'To');
    await to.input.fill('lovel');
    const ada = page.getByRole('option', { name: /Ada Lovelace/ });
    await expect(ada).toContainText('ada@example.org');
    // The first is highlighted: Enter picks them.
    await expect(ada).toHaveAttribute('data-highlighted');
    await page.keyboard.press('Enter');
    await expect(to.chip('Ada Lovelace <ada@example.org>')).toBeVisible();
    await expect(to.input).toHaveValue('');
    await to.input.fill('grace hop');
    await page.getByRole('option', { name: /Grace Hopper/ }).click();
    await expect(to.chip('Grace Hopper <grace@example.net>')).toBeVisible();
    // Tab picks too, and stays for the next.
    await page.keyboard.press('Backspace');
    await expect(to.chips).toHaveCount(1);
    await page.keyboard.type('hop');
    await expect(page.getByRole('option', { name: /Grace Hopper/ })).toHaveAttribute('data-highlighted');
    await page.keyboard.press('Tab');
    await expect(to.chip('Grace Hopper <grace@example.net>')).toBeVisible();
    await expect(to.input).toBeFocused();
    // Mail sent in bulk is nobody to suggest.
    await to.input.fill('store');
    await expect(page.getByRole('option')).toHaveCount(0);
  });

  test('Enter before the suggestions have come waits for them, nobody from the last word is offered meanwhile, and a whole address stays as typed', async ({
    page,
  }) => {
    await page.goto('/inbox');
    await compose(page).click();
    const to = recipients(composer(page, 'New message'), 'To');
    await to.input.fill('grace');
    await expect(page.getByRole('option', { name: /Grace Hopper/ })).toBeVisible();
    const held = Promise.withResolvers<void>();
    await page.route('**/api/mail/addresses**', async (route) => {
      await held.promise;
      await route.continue();
    });
    const asked = page.waitForRequest('**/api/mail/addresses**');
    await to.input.fill('lovel');
    await asked;
    await expect(page.getByRole('option')).toHaveCount(0);
    await page.keyboard.press('Enter');
    await expect(to.input).toHaveValue('lovel');
    held.resolve();
    await expect(to.chip('Ada Lovelace <ada@example.org>')).toBeVisible();
    await expect(to.chips).toHaveCount(1);

    // Typed past anyone it could be, it is still being typed.
    await to.input.pressSequentially('grac');
    await expect(page.getByRole('option', { name: /Grace Hopper/ })).toBeVisible();
    await to.input.pressSequentially('x');
    await expect(page.getByRole('option')).toHaveCount(0);
    await expect(to.input).toHaveValue('gracx');
    await expect(to.chips).toHaveCount(1);
    await to.input.fill('');

    // The start of Grace's address, and an address already.
    await to.input.pressSequentially('grace@example.ne');
    const grace = page.getByRole('option', { name: /Grace Hopper/ });
    await expect(grace).toBeVisible();
    await expect(grace).not.toHaveAttribute('data-highlighted');
    await page.keyboard.press('Enter');
    await expect(to.chip('grace@example.ne')).toBeVisible();
  });

  test('@ or + and a name in the text suggests whom to name, as Gmail does: a pick is their name there, and on To unless they are on it or Cc', async ({
    page,
  }) => {
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    const to = recipients(writing, 'To');
    await writing.getByRole('button', { name: 'Cc', exact: true }).click();
    await page.keyboard.type('grace@example.net,');
    const text = writing.getByRole('textbox', { name: 'Message' });
    await text.click();
    await page.keyboard.type('Thanks +lovel');
    await expect(page.getByRole('option', { name: /Ada Lovelace/ })).toContainText('ada@example.org');
    await page.keyboard.press('Enter');
    await expect(text).toHaveValue('Thanks +Ada Lovelace ');
    await expect(to.chip('Ada Lovelace <ada@example.org>')).toBeVisible();

    await page.keyboard.type('and @grace');
    await page.getByRole('option', { name: /Grace Hopper/ }).click();
    await expect(text).toHaveValue('Thanks +Ada Lovelace and @Grace Hopper ');
    // On Cc already, she stays there.
    await expect(to.chips).toHaveCount(1);
    await expect(recipients(writing, 'Cc').chips).toHaveCount(1);
    await expect(text).toBeFocused();

    // Escape closes the list and leaves the draft open; the address typed out is no one to name.
    await page.keyboard.type('@lovel');
    await expect(page.getByRole('option')).not.toHaveCount(0);
    await page.keyboard.press('Escape');
    await expect(page.getByRole('option')).toHaveCount(0);
    await expect(writing).toBeVisible();
    await page.keyboard.type(' ada@example');
    await expect(page.getByRole('option')).toHaveCount(0);
  });

  test('attaches files, which go with the mail, and one taken off does not', async ({ page, sift }) => {
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    // Tab makes it a chip, and closes the suggestions, which hide the rest of the composer from assistive tech while open.
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Plans');
    const picked = page.waitForEvent('filechooser');
    await writing.getByRole('button', { name: 'Attach files' }).click();
    await (
      await picked
    ).setFiles([
      { name: 'roof.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 roof') },
      { name: 'old.txt', mimeType: 'text/plain', buffer: Buffer.from('old') },
    ]);
    const files = writing.getByRole('list', { name: 'Attachments' });
    // Each says its size once it has uploaded, and how much has gone until then.
    await expect(files.getByRole('listitem')).toHaveText(['roof.pdf13 bytes', 'old.txt3 bytes']);
    await files.getByRole('button', { name: 'Remove old.txt' }).click();
    await expect(files.getByRole('listitem')).toHaveText(['roof.pdf13 bytes']);
    // A reload keeps what has uploaded with the draft.
    await page.reload();
    await expect(files.getByRole('listitem')).toHaveText(['roof.pdf13 bytes']);
    await writing.getByRole('button', { name: /^Send/ }).click();

    await sendNow(page, 'Plans');
    const [sent] = sift.sent();
    expect(sent!.raw).toContain(`filename*=UTF-8''roof.pdf`);
    expect(sent!.raw).not.toContain('old.txt');
    expect(sent!.raw).toContain(Buffer.from('%PDF-1.4 roof').toString('base64'));
  });

  test('attaches a picture pasted into the text', async ({ page }) => {
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    const text = writing.getByRole('textbox', { name: 'Message' });
    await text.fill('Here it is.');
    await page.evaluate(`{
      const pasted = new DataTransfer();
      pasted.items.add(new File(['PNG'], 'image.png', { type: 'image/png' }));
      document.querySelector('[role=dialog] textarea[aria-label=Message]').dispatchEvent(new ClipboardEvent('paste', { clipboardData: pasted, bubbles: true, cancelable: true }));
    }`);
    await expect(writing.getByRole('list', { name: 'Attachments' }).getByRole('listitem')).toHaveText(['image.png3 bytes']);
    await expect(text).toHaveValue('Here it is.');
  });

  test.describe('when Mild could not answer', () => {
    test.use({ allow: ['status of 503'] });

    test('Send tried again after a failure goes as the same message, but a draft changed since goes as a new one', async ({ page, sift }) => {
      const ids: string[] = [];
      let fail = 2;
      await page.route('**/api/mail/send', async (route) => {
        ids.push((route.request().postDataJSON() as { id: string }).id);
        if (fail-- > 0) await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'Try again.' }) });
        else await route.continue();
      });
      await page.goto('/inbox');
      await compose(page).click();
      const writing = composer(page, 'New message');
      await recipients(writing, 'To').input.fill('ada@example.org');
      await page.keyboard.press('Tab');
      await writing.getByRole('textbox', { name: 'Subject' }).fill('Lunch');
      await writing.getByRole('textbox', { name: 'Message' }).fill('See you at noon.');
      const sendIt = writing.getByRole('button', { name: /^Send/ });
      // Each failure says so, and Open draft brings it back as it was, with the Message-ID of the press that failed.
      for (const tries of [1, 2]) {
        await sendIt.click();
        await toast(page, 'Lunch').getByRole('button', { name: 'Dismiss' }).click();
        await expect.poll(() => ids.length).toBe(tries);
        const failed = failureToast(page, 'Not sent: Lunch');
        await expect(failed).toContainText('Try again.');
        // The failure is said as an alert, and its toast is hidden from assistive technology.
        await toasts(page).getByRole('button', { name: 'Open draft', includeHidden: true }).click();
        await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('See you at noon.');
      }
      expect(ids[1]).toBe(ids[0]);

      await writing.getByRole('textbox', { name: 'Message' }).fill('See you at one.');
      await sendIt.click();
      await sendNow(page, 'Lunch');
      expect(ids).toHaveLength(3);
      expect(ids[2]).not.toBe(ids[0]);
      const [sent] = sift.sent();
      expect(readSent(sent!.raw).headers['Message-ID']).toBe(ids[2]);
    });
  });

  test('what is written is kept in the browser through a reload, and a draft discarded can be had back', async ({ page }) => {
    await page.goto('/');
    await compose(page).click();
    const writing = composer(page, 'New message');
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Message' }).fill('Half written');
    await page.reload();
    await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('Half written');
    await expect(recipients(writing, 'To').chip('ada@example.org')).toBeVisible();
    expect(await page.evaluate("Object.values(localStorage).some(value => value.includes('Half written'))")).toBe(false);

    await writing.getByRole('button', { name: 'Discard' }).click();
    await expect(writing).toHaveCount(0);
    await toast(page, 'To ada@example.org').getByRole('button', { name: /^Undo/ }).click();
    const text = writing.getByRole('textbox', { name: 'Message' });
    await expect(text).toHaveValue('Half written');

    // The text reaches the presses, but for the panel's own padding, and grows past them rather than scroll in a box.
    const box = await boxOf(text);
    expect((await boxOf(writing.getByRole('contentinfo'))).y - (box.y + box.height)).toBeLessThanOrEqual(24);
    await text.fill('Line\n'.repeat(80));
    await expect.poll(() => text.evaluate((area: { scrollHeight: number; clientHeight: number }) => area.scrollHeight - area.clientHeight)).toBe(0);
  });

  test('a draft closed is in Drafts, on another device too, opens where it was left, and goes once sent', async ({ page, sift }) => {
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Roof');
    await writing.getByRole('textbox', { name: 'Message' }).fill('Half written');
    await writing.getByRole('button', { name: 'Close' }).click();
    await expect(writing).toHaveCount(0);

    // Another device has none of this browser's copy.
    await anotherDevice(page);
    await page.reload();
    await sections(page).getByRole('link', { name: 'Drafts' }).click();
    await path(page).toBe('/drafts');
    const row = page.getByRole('row').filter({ hasText: 'Roof' });
    await expect(row).toContainText('ada@example.org');
    await expect(row).toContainText('Half written');
    await row.click();
    await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('Half written');
    await expect(recipients(writing, 'To').chip('ada@example.org')).toBeVisible();

    await writing.getByRole('button', { name: /^Send/ }).click();
    await sendNow(page, 'Roof');
    expect(sift.sent()).toHaveLength(1);
    await expect(page.getByText('No drafts.')).toBeVisible();
  });

  test('a reply begun is open in its conversation when it opens again, on another device too, and its row says Draft', async ({ page, sift }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
    const open = reader(page);
    await open.getByRole('button', { name: /^Reply(?! all| to)/ }).click();
    const writing = composer(page, 'Reply');
    await expect(writing.getByRole('textbox', { name: 'Message' })).toBeFocused();
    await page.keyboard.type('Thursday might work.');
    await open.getByRole('button', { name: 'Back to Inbox' }).click();
    const row = inboxRow(page, 'Lunch on Thursday?');
    await expect(row).toContainText('Ada Lovelace, Draft');
    await expect(inboxRow(page, 'Notes from the review')).not.toContainText('Draft');

    // Another device has none of this browser's copy.
    await anotherDevice(page);
    await page.reload();
    await expect(row).toContainText('Ada Lovelace, Draft');
    await row.getByRole('cell').nth(2).click();
    await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('Thursday might work.');
    await param(page, 'compose').toBe('reply');

    await writing.getByRole('button', { name: /^Send/ }).click();
    await sendNow(page, 'Re: Lunch on Thursday?');
    expect(sift.sent()).toHaveLength(1);
    // Sent, the box stays closed.
    await openArchived(page, 'Re: Lunch on Thursday?');
    await expect(open.getByRole('article').last()).toContainText('Thursday might work.');
    await expect(writing).toHaveCount(0);
  });

  test('reading a scheduled message without editing it keeps its delivery time', async ({ page }) => {
    await page.goto('/drafts');
    await compose(page).click();
    const writing = composer(page, 'New message');
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Tomorrow');
    await writing.getByRole('button', { name: 'Schedule send' }).click();
    await page.getByRole('menuitem', { name: /^Tomorrow morning/ }).click();
    const row = page.getByRole('row').filter({ hasText: 'Tomorrow' });
    await expect(row).toContainText('Sends');
    await dismiss(page, 'Tomorrow');
    await row.click();
    await expect(writing.getByText(/Scheduled for/)).toBeVisible();
    await writing.getByRole('button', { name: 'Close' }).click();
    await expect(writing).toHaveCount(0);
    await page.reload();
    await expect(row).toContainText('Sends');
  });

  test('Schedule send saves it to go later, said in Drafts, and Undo makes it a draft again', async ({ page, sift }) => {
    await page.goto('/drafts');
    await compose(page).click();
    const writing = composer(page, 'New message');
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Tomorrow');
    await writing.getByRole('button', { name: 'Schedule send' }).click();
    await page.getByRole('menuitem', { name: /^Tomorrow morning/ }).click();
    await expect(writing).toHaveCount(0);
    await expect(toast(page, 'Tomorrow')).toContainText('Scheduled for');
    const row = page.getByRole('row').filter({ hasText: 'Tomorrow' });
    await expect(row).toContainText('Sends');
    expect(sift.sent()).toEqual([]);

    await toast(page, 'Tomorrow').getByRole('button', { name: /^Undo/ }).click();
    await expect(writing.getByRole('textbox', { name: 'Subject' })).toHaveValue('Tomorrow');
    await writing.getByRole('button', { name: 'Close' }).click();
    await expect(row).toBeVisible();
    await expect(row).not.toContainText('Sends');

    // A time picked, which must be from now on.
    await row.click();
    await writing.getByRole('button', { name: 'Schedule send' }).click();
    await page.getByRole('menuitem', { name: 'Pick a date and time…' }).click();
    const picker = page.getByRole('dialog', { name: 'Schedule send' });
    await picker.locator('input[type="datetime-local"]').fill('2001-01-01T08:00');
    await expect(picker.getByRole('button', { name: 'Schedule send' })).toBeDisabled();
    await picker.locator('input[type="datetime-local"]').fill('2030-01-01T08:00');
    await picker.getByRole('button', { name: 'Schedule send' }).click();
    await expect(row).toContainText('Sends');
  });

  test('a draft discarded is gone from Drafts', async ({ page }) => {
    await page.goto('/drafts');
    await compose(page).click();
    const writing = composer(page, 'New message');
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Never mind');
    await writing.getByRole('button', { name: 'Close' }).click();
    const row = page.getByRole('row').filter({ hasText: 'Never mind' });
    await expect(row).toContainText('No one yet');
    await row.click();
    await writing.getByRole('button', { name: 'Discard' }).click();
    await expect(page.getByText('No drafts.')).toBeVisible();
  });

  test('a draft with nothing written in it is not kept, and one emptied goes without a word', async ({ page }) => {
    await page.goto('/?message=m6&compose=all');
    const reply = composer(page, 'Reply to all');
    await expect(reply.getByRole('textbox', { name: 'Message' })).toBeFocused();
    await reply.getByRole('button', { name: 'Discard' }).click();
    await expect(reply).toHaveCount(0);
    await expect(toasts(page).getByRole('dialog')).toHaveCount(0);
    // Written and taken back out is as good as never written.
    await page.goto('/?message=m6&compose=all');
    await reply.getByRole('textbox', { name: 'Message' }).fill('Thursday works.');
    await reply.getByRole('textbox', { name: 'Message' }).fill('');
    await reply.getByRole('button', { name: 'Discard' }).click();
    await expect(reply).toHaveCount(0);
    await expect(toasts(page).getByRole('dialog')).toHaveCount(0);

    await page.goto('/drafts');
    await expect(page.getByText('No drafts.')).toBeVisible();
    await compose(page).click();
    const writing = composer(page, 'New message');
    const subject = writing.getByRole('textbox', { name: 'Subject' });
    await subject.fill('Never mind');
    await writing.getByRole('button', { name: 'Close' }).click();
    const row = page.getByRole('row').filter({ hasText: 'Never mind' });
    await row.click();
    await subject.fill('');
    await writing.getByRole('button', { name: 'Close' }).click();
    await expect(page.getByText('No drafts.')).toBeVisible();
    await page.reload();
    await expect(page.getByText('No drafts.')).toBeVisible();
  });

  test.describe('with Mild slow to say which drafts it has', () => {
    /** Holds Mild's answer for the person's drafts until `answer()`. */
    async function holdDrafts(page: Page) {
      let answer = () => {};
      const answered = new Promise<void>((done) => {
        answer = done;
      });
      await page.route(
        (url) => url.pathname === '/api/mail/drafts',
        async (route) => {
          await answered;
          await route.continue();
        },
      );
      return answer;
    }

    /** Each composer drawn (`drawn`), and each of its properties that moved as it was (`slid`). */
    const watchComposer = (page: Page) =>
      page.addInitScript(`
        window.composer = { drawn: 0, slid: [] };
        const seen = new WeakSet();
        document.addEventListener('transitionrun', (event) => {
          if (event.target.getAttribute?.('role') === 'dialog') composer.slid.push(event.propertyName);
        });
        new MutationObserver((changes) => {
          for (const change of changes)
            for (const node of change.addedNodes) {
              if (node.nodeType !== 1) continue;
              const dialogs = [...(node.matches('[role="dialog"]') ? [node] : []), ...node.querySelectorAll('[role="dialog"]')];
              for (const dialog of dialogs)
                if (!seen.has(dialog) && dialog.textContent.includes('New message')) {
                  seen.add(dialog);
                  composer.drawn += 1;
                }
            }
        }).observe(document, { subtree: true, childList: true });
      `);

    test('Compose opens the composer at once, and once, sliding in', async ({ page }) => {
      await watchComposer(page);
      await page.goto('/inbox');
      await expect(inboxRows(page).first()).toBeVisible();
      const answer = await holdDrafts(page);
      await compose(page).click();
      const writing = composer(page, 'New message');
      await expect(recipients(writing, 'To').input).toBeFocused();
      answer();
      await expect.poll(() => page.evaluate('composer.slid')).toContain('translate');
      await boxOf(writing);
      expect(await page.evaluate('composer.drawn')).toBe(1);
    });

    test('opened from its address, a draft is drawn in place, and Mild’s newer copy is taken as it comes', async ({ page }) => {
      await page.goto('/inbox?compose=new&draft=roof');
      const writing = composer(page, 'New message');
      await writing.getByRole('textbox', { name: 'Subject' }).fill('Roof');
      await writing.getByRole('textbox', { name: 'Message' }).fill('Written on the phone');
      await writing.getByRole('button', { name: 'Close' }).click();
      await expect(writing).toHaveCount(0);
      await sections(page).getByRole('link', { name: 'Drafts' }).click();
      await expect(page.getByRole('row').filter({ hasText: 'Roof' })).toBeVisible();

      // Another device has none of this browser's copy, nor the list of drafts it kept.
      await anotherDevice(page);
      await watchComposer(page);
      const answer = await holdDrafts(page);
      await page.goto('/inbox?compose=new&draft=roof');
      await expect(recipients(writing, 'To').input).toBeFocused();
      await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('');
      answer();
      await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('Written on the phone');
      await expect(writing.getByRole('textbox', { name: 'Subject' })).toHaveValue('Roof');
      await boxOf(writing);
      expect(await page.evaluate('composer')).toEqual({ drawn: 1, slid: [] });
    });
  });

  test('a press outside slides the composer away once, without it coming back while Back is followed', async ({ page }) => {
    await page.goto('/inbox');
    await expect(inboxRows(page).first()).toBeVisible();
    // Beside the rail's links: a press on one, though the panel is over it, goes to its section (e2e/sections.spec.ts).
    const link = await boxOf(sections(page).getByRole('link', { name: 'Archive' }));
    await compose(page).click();
    const writing = composer(page, 'New message');
    await expect(recipients(writing, 'To').input).toBeFocused();
    // Whether a composer is drawn open again once this one has begun to close; it is a new panel, not this one.
    await page.evaluate(`
      window.composer = { closing: false, reopened: false };
      new MutationObserver(() => {
        if (!document.querySelector('[role="dialog"][data-open]')) composer.closing = true;
        else if (composer.closing) composer.reopened = true;
      }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-open'] });
    `);
    await page.mouse.click(link.x / 2, link.y + link.height / 2);
    await expect(writing).toHaveCount(0);
    await param(page, 'compose').toBeNull();
    await path(page).toBe('/inbox');
    await param(page, 'message').toBeNull();
    expect(await page.evaluate('composer')).toEqual({ closing: true, reopened: false });
  });

  test('From lists every mailbox, one Mild may not send from yet too, so which one it goes from can always be seen and changed', async ({ page }) => {
    await page.goto('/inbox');
    await expect(inboxRows(page).first()).toBeVisible();
    await page.keyboard.press('c');
    const writing = composer(page, 'New message');
    await expect(writing.getByRole('combobox', { name: 'From' })).toContainText(ME);
    await writing.getByRole('combobox', { name: 'From' }).click();
    await page.getByRole('option', { name: WORK, exact: true }).click();
    await expect(writing.getByText(`Mild can’t send from ${WORK} yet`)).toBeVisible();
  });

  test('from a mailbox Google has not let Mild send from, there is nothing to write in, only the press that asks', async ({ page, sift }) => {
    await page.goto('/inbox');
    await switchMailbox(page, WORK);
    await page.keyboard.press('c');
    const writing = composer(page, 'New message');
    await expect(writing.getByText(`Mild can’t send from ${WORK} yet`)).toBeVisible();
    // Back to this draft, which the address names, once Google has said yes.
    const back = new URLSearchParams({ grant: 'send', mailbox: WORK, to: '/inbox?compose=new&draft=' }).toString();
    await expect(writing.getByRole('link', { name: 'Let Mild send' })).toHaveAttribute(
      'href',
      new RegExp(`^/auth/login\\?${back.replaceAll(/[.*+?^${}()|[\]\\]/g, '\\$&')}[0-9a-f-]{36}$`),
    );
    await expect(writing.getByRole('textbox')).toHaveCount(0);
    await expect(writing.getByRole('button', { name: /^Send/ })).toHaveCount(0);

    await writing.getByRole('combobox', { name: 'From' }).click();
    await page.getByRole('option', { name: ME, exact: true }).click();
    await expect(writing.getByRole('link', { name: 'Let Mild send' })).toHaveCount(0);
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await expect(writing.getByRole('button', { name: /^Send/ })).toBeEnabled();
    expect(sift.sent()).toEqual([]);
  });

  test('a reply is from the mailbox its message came to, whichever is chosen, to its sender, in its conversation', async ({ page, sift }) => {
    await page.goto('/');
    await switchMailbox(page, WORK);
    await page.goto('/?message=m6&compose=reply');
    const writing = composer(page, 'Reply');
    // Written in the reader, under the message it answers.
    await expect(readerHeading(page, 'Lunch on Thursday?')).toBeVisible();
    await expect(reader(page).getByText('Are you free for lunch on Thursday?', { exact: true })).toBeVisible();
    await expect(writing.getByRole('textbox', { name: 'Message' })).toBeFocused();
    // Its lines folded into whom it goes to, as Gmail folds a reply's, until that is pressed.
    await expect(writing.getByRole('combobox', { name: 'From' })).toHaveCount(0);
    await expect(recipients(writing, 'To').input).toHaveCount(0);
    await writing.getByRole('button', { name: 'To Ada Lovelace: show who it goes to' }).click();
    await expect(recipients(writing, 'To').input).toBeFocused();
    await expect(writing.getByRole('combobox', { name: 'From' })).toContainText(ME);
    await expect(recipients(writing, 'To').chip('Ada Lovelace <ada@example.org>')).toBeVisible();
    await expect(writing.getByRole('button', { name: 'Cc', exact: true })).toBeVisible();
    await expect(writing.getByRole('textbox', { name: 'Subject' })).toHaveCount(0);
    await writing.getByRole('textbox', { name: 'Message' }).focus();
    await page.keyboard.type('Thursday works.');
    await writing.getByRole('button', { name: /^Send/ }).click();

    await sendNow(page, 'Re: Lunch on Thursday?');
    await expect(writing).toHaveCount(0);
    // The message it answers is still open.
    await expect(readerHeading(page, 'Lunch on Thursday?')).toBeVisible();
    const [sent] = sift.sent();
    expect(sent).toMatchObject({ mailbox: ME, threadId: 't6' });
    // Under it, the message it answers, quoted as Gmail quotes it, though ••• was never pressed.
    expect(readSent(sent!.raw).text).toMatch(
      /^Thursday works\.\r\n\r\nOn .+, Ada Lovelace <ada@example\.org> wrote:\r\n\r\n> Are you free for lunch on Thursday\?$/,
    );
    expect(readSent(sent!.raw).headers).toMatchObject({
      From: ME,
      To: '"Ada Lovelace" <ada@example.org>',
      Subject: 'Re: Lunch on Thursday?',
      'In-Reply-To': '<thursday@example.org>',
      References: '<lunch@example.org> <thursday@example.org>',
    });
  });

  test('a reply to all has Cc and Bcc on its folded line, and what it goes to can all be changed', async ({ page, sift }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Notes from the review').getByRole('cell').nth(2).click();
    await reader(page)
      .getByRole('button', { name: /^Reply all(?!,)/ })
      .click();
    const writing = composer(page, 'Reply to all');
    await expect(writing.getByRole('textbox', { name: 'Message' })).toBeFocused();
    // Its Cc line is open already, with whom the message was to.
    await expect(writing.getByRole('button', { name: 'Cc', exact: true })).toHaveCount(0);
    await writing.getByRole('button', { name: 'Bcc', exact: true }).click();
    await expect(recipients(writing, 'Bcc').input).toBeFocused();
    await page.keyboard.type('ada@example.org');
    await page.keyboard.press('Tab');
    const cc = recipients(writing, 'Cc');
    await expect(cc.chips).toHaveCount(12);
    await writing.getByRole('button', { name: 'Remove reviewer12@example.net' }).click();
    await cc.input.fill('grace+notes@example.net');
    await page.keyboard.press('Tab');
    await recipients(writing, 'To').input.fill('lin@example.com');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Message' }).fill('Thanks.');
    await writing.getByRole('button', { name: /^Send/ }).click();

    await sendNow(page, 'Re: Notes from the review');
    const { headers } = readSent(sift.sent()[0]!.raw);
    expect(headers.To).toBe('"Grace Hopper" <grace@example.net>, lin@example.com');
    expect(headers.Cc).toBe([...Array.from({ length: 11 }, (_, i) => `reviewer${i + 1}@example.net`), 'grace+notes@example.net'].join(', '));
    expect(headers.Bcc).toBe('ada@example.org');
  });

  test('Cc on a reply’s folded line opens its lines in Cc, and adds to whom it goes', async ({ page, sift }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
    await reader(page)
      .getByRole('button', { name: /^Reply(?! all| to)/ })
      .click();
    const writing = composer(page, 'Reply');
    await expect(writing.getByRole('group', { name: 'To', exact: true })).toContainText('Ada Lovelace');
    await writing.getByRole('button', { name: 'Cc', exact: true }).click();
    await expect(recipients(writing, 'Cc').input).toBeFocused();
    await expect(recipients(writing, 'To').chip('Ada Lovelace <ada@example.org>')).toBeVisible();
    await page.keyboard.type('grace@example.net');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Message' }).fill('Thursday works.');
    await writing.getByRole('button', { name: /^Send/ }).click();

    await sendNow(page, 'Re: Lunch on Thursday?');
    expect(readSent(sift.sent()[0]!.raw).headers).toMatchObject({ To: '"Ada Lovelace" <ada@example.org>', Cc: 'grace@example.net' });
  });

  test('R in the reader replies to the conversation, and Ctrl+Enter sends it and archives the conversation, with the reply in it', async ({ page, sift }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
    const open = reader(page);
    // Its key is bound once the press is drawn.
    await expect(open.getByRole('button', { name: /^Reply(?! to | all|,)/ })).toBeVisible();
    await page.keyboard.press('r');
    const writing = composer(page, 'Reply');
    await expect(writing.getByRole('button', { name: /^To Ada Lovelace/ })).toBeVisible();
    await expect(writing.getByRole('textbox', { name: 'Message' })).toBeFocused();
    // Written in place under the conversation, which stays on the page above it.
    const asked = open.getByText('Are you free for lunch on Thursday?', { exact: true });
    await expect(asked).toBeInViewport();
    expect((await boxOf(asked)).y).toBeLessThan((await boxOf(writing)).y);
    await expect(page.getByRole('dialog')).toHaveCount(0);
    await param(page, 'compose').toBe('reply');
    await page.keyboard.type('Thursday works.');
    await page.keyboard.press('Control+Enter');
    await expect(writing).toHaveCount(0);
    await expect(open).toHaveCount(0);
    await expect(inboxRow(page, 'Lunch on Thursday?')).toHaveCount(0);

    await sendNow(page, 'Re: Lunch on Thursday?');
    expect(readSent(sift.sent()[0]!.raw).headers).toMatchObject({ 'In-Reply-To': '<thursday@example.org>' });

    // The reply is the newest, so it is the one open and Ada's is folded above it.
    await openArchived(page, 'Re: Lunch on Thursday?');
    // From the account, said as a mail app says it.
    await expect(open.getByRole('article').last().getByText('me', { exact: true })).toBeVisible();
    await expect(reader(page).getByText('Thursday works.')).toBeVisible();
    await expect(reader(page).getByRole('button', { expanded: false }).filter({ hasText: 'Thursday works.' })).toHaveCount(0);
    await expect(reader(page).getByRole('button', { name: /^Ada/, expanded: false })).toHaveCount(1);

    // Answering the person's own reply goes to whom it went, as Gmail answers it, not back to them.
    await page.keyboard.press('r');
    await expect(composer(page, 'Reply').getByRole('button', { name: /^To Ada Lovelace: / })).toBeVisible();
  });

  test('a reply is in its conversation as Send is pressed, sending until Gmail has it, to whom it went, and Undo takes it out', async ({ page, sift }) => {
    await page.clock.install();
    await lunchArchived(page, sift);
    const open = reader(page);
    await open.getByRole('button', { name: /^Reply(?! all| to)/ }).click();
    const writing = composer(page, 'Reply');
    await expect(writing.getByRole('textbox', { name: 'Message' })).toBeFocused();
    await page.keyboard.type('Thursday works.');
    await writing.getByRole('button', { name: /^Send/ }).click();

    const mine = open.getByRole('article').last();
    await expect(open.getByRole('article')).toHaveCount(2);
    await expect(mine).toContainText('Thursday works.');
    await expect(mine).toContainText('Sending…');
    // The person has two mailboxes, and their own mail names only whom it went to.
    await expect(mine.getByText('ada@example.org')).toBeVisible();
    await expect(mine).not.toContainText(ME);
    expect(sift.sent()).toEqual([]);

    await toast(page, 'Re: Lunch on Thursday?').getByRole('button', { name: /^Undo/ }).click();
    await expect(open.getByRole('article')).toHaveCount(1);
    await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('Thursday works.');

    await writing.getByRole('button', { name: /^Send/ }).click();
    await expect(mine).toContainText('Sending…');
    // The toast is low on the screen, and one pointed at waits.
    await page.mouse.move(0, 0);
    await page.clock.runFor(8000);
    await page.clock.resume();
    await expect(toast(page, 'Re: Lunch on Thursday?')).toContainText('Sent');
    await expect(mine).not.toContainText('Sending…');
    await expect(mine).toContainText('Thursday works.');
    await expect(mine).not.toContainText(ME);
    await expect(open.getByRole('article')).toHaveCount(2);
    expect(sift.sent()).toHaveLength(1);
  });

  test('Send & Archive takes the conversation out of the inbox at once, archives it once the reply has gone, and Undo brings both back', async ({
    page,
    sift,
  }) => {
    await page.clock.install();
    await page.goto('/inbox');
    const row = inboxRow(page, 'Lunch on Thursday?');
    const id = (await row.getAttribute('data-holds'))!.split('/')[1]!;
    await row.getByRole('cell').nth(2).click();
    await reader(page)
      .getByRole('button', { name: /^Reply(?! all| to)/ })
      .click();
    const writing = composer(page, 'Reply');
    await page.keyboard.type('Thursday works.');
    await writing.getByRole('button', { name: /^Send & Archive/ }).click();
    // Back on the list, without it.
    await expect(reader(page)).toHaveCount(0);
    await expect(row).toHaveCount(0);

    await toast(page, 'Re: Lunch on Thursday?').getByRole('button', { name: /^Undo/ }).click();
    await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('Thursday works.');
    expect(sift.sent()).toEqual([]);
    expect(sift.google().mailbox(ME).labelsOf(id)).toContain('INBOX');

    await writing.getByRole('button', { name: /^Send & Archive/ }).click();
    await expect(row).toHaveCount(0);
    await page.clock.resume();
    await sendNow(page, 'Re: Lunch on Thursday?');
    await expect(toast(page, 'Re: Lunch on Thursday?')).toContainText('Sent & archived');
    expect(sift.sent()).toHaveLength(1);
    await expect.poll(() => sift.google().mailbox(ME).labelsOf(id)).not.toContain('INBOX');
    await page.reload();
    await expect(inboxRow(page, 'Re: Lunch on Thursday?')).toHaveCount(0);
    await expect(row).toHaveCount(0);
  });

  test('Send & Archive is offered on a phone, for a conversation opened by its address', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/inbox?message=m6&thread=t6');
    await reader(page).getByRole('button', { name: 'Reply', exact: true }).click();
    await expect(composer(page, 'Reply').getByRole('button', { name: /^Send & Archive/ })).toBeVisible();
  });

  test('Send & Archive is not offered for a conversation already archived', async ({ page, sift }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
    await reader(page).getByRole('button', { name: 'Archive' }).first().click();
    await dismiss(page, 'Lunch on Thursday?');
    await expect.poll(() => sift.google().mailbox(ME).labelsOf('m6')).not.toContain('INBOX');
    await sections(page).getByRole('link', { name: 'Archive' }).click();
    await page.getByRole('row').filter({ hasText: 'Lunch on Thursday?' }).click();
    await reader(page)
      .getByRole('button', { name: /^Reply(?! all| to)/ })
      .click();
    const writing = composer(page, 'Reply');
    await expect(writing.getByRole('button', { name: /^Send/ })).toBeVisible();
    await expect(writing.getByRole('button', { name: /^Send & Archive/ })).toHaveCount(0);
  });

  test('a reply box stays with its conversation: the next one opens without it', async ({ page }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
    const open = reader(page);
    await open.getByRole('button', { name: /^Reply(?! all| to)/ }).click();
    await expect(composer(page, 'Reply').getByRole('textbox', { name: 'Message' })).toBeFocused();
    await open.getByRole('button', { name: 'Next' }).click();
    await expect(readerHeading(page, 'Notes from the review')).toBeVisible();
    await expect(composer(page, 'Reply')).toHaveCount(0);
    await param(page, 'compose').toBeNull();
  });

  test('the Reply under the conversation answers its newest, in the box at its foot', async ({ page, sift }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
    const open = reader(page);
    await open.getByRole('button', { name: /^Reply(?! all| to)/ }).click();
    const writing = composer(page, 'Reply');
    await expect(writing.getByRole('textbox', { name: 'Message' })).toBeFocused();
    // The newest needs no saying, and the address names only the reader's own message.
    await expect(writing.getByText(/^Replying to/)).toHaveCount(0);
    await param(page, 'answering').toBeNull();
    expect((await boxOf(writing)).y).toBeGreaterThan((await boxOf(open.getByRole('article').last())).y);
    await page.keyboard.type('Thanks.');
    await page.keyboard.press('Control+Enter');

    await sendNow(page, 'Re: Your March bill');
    expect(readSent(sift.sent()[0]!.raw).headers).toMatchObject({ 'In-Reply-To': '<march@utility.example.net>' });
  });

  for (const [where, size] of [
    ['on a computer', null],
    ['on a phone', PHONE],
  ] as const)
    test(`${where} a reply box starts where the message's text does, and what it is, To, its text and Send start on one line`, async ({ page }) => {
      if (size) await page.setViewportSize(size);
      await page.goto('/inbox');
      await page.getByRole('cell', { name: 'Lunch on Thursday?' }).last().click();
      const open = reader(page);
      const text = await boxOf(open.getByText('Are you free for lunch on Thursday?', { exact: true }));
      await open.getByRole('button', { name: 'Reply to Ada Lovelace' }).click();
      const writing = composer(page, 'Reply');
      await expect(writing.getByRole('textbox', { name: 'Message' })).toBeFocused();
      expect((await boxOf(writing)).x).toBe(text.x);
      const edge = (await boxOf(writing.getByRole('group', { name: 'To' }).getByText('To', { exact: true }))).x;
      expect((await boxOf(writing)).x).toBeLessThan(edge);
      for (const part of [
        writing.getByRole('button', { name: 'Reply: change it' }).getByText('Reply', { exact: true }),
        writing.getByRole('button', { name: /^Send/ }),
      ])
        expect(Math.round((await boxOf(part)).x)).toBe(Math.round(edge));
      // The name follows To as the message head's addresses follow theirs, not past a column wide enough for Subject.
      expect((await boxOf(writing.getByText('Ada Lovelace', { exact: true }))).x - edge).toBeLessThan(32);
    });

  test('an earlier message is answered from its own head, in the box at the foot of the conversation, which a reload keeps', async ({ page, sift }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
    const open = reader(page);
    // Unread, so all three are open; the oldest is May's.
    const may = open.getByRole('article').first();
    await expect(open.getByRole('article')).toHaveCount(3);
    await may.getByRole('button', { name: 'Reply to Utility' }).click();
    const writing = composer(page, 'Reply');
    await expect(writing.getByText(/^Replying to Utility, /)).toBeVisible();
    await expect(writing.getByRole('textbox', { name: 'Message' })).toBeFocused();
    await expect(writing).toBeInViewport();
    expect((await boxOf(writing)).y).toBeGreaterThan((await boxOf(open.getByRole('article').last())).y);
    await param(page, 'message').toBe('m11');
    await param(page, 'answering').toBe('m13');
    await page.keyboard.type('Paid already.');

    await page.reload();
    await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('Paid already.');
    await expect(writing.getByText(/^Replying to Utility, /)).toBeVisible();
    // Read now, the conversation opens on its newest and the message answered.
    await expect(open.getByRole('article')).toHaveCount(2);
    await writing.getByRole('button', { name: /^Send/ }).click();

    await sendNow(page, 'Re: Your May bill');
    await expect(writing).toHaveCount(0);
    await param(page, 'answering').toBeNull();
    await openArchived(page, 'Re: Your May bill');
    await expect(open.getByRole('article').last()).toContainText('Paid already.');
    const [sent, ...more] = sift.sent();
    expect(more).toEqual([]);
    expect(sent).toMatchObject({ threadId: 'bills' });
    expect(readSent(sent!.raw).headers).toMatchObject({
      To: '"Utility" <billing@utility.example.net>',
      Subject: 'Re: Your May bill',
      'In-Reply-To': '<may@utility.example.net>',
      References: '<may@utility.example.net>',
    });
  });

  test('••• under a reply puts the message it answers in the text, quoted, to edit, and it goes once', async ({ page, sift }) => {
    await lunchArchived(page, sift);
    // Its key is bound once the press is drawn.
    await expect(reader(page).getByRole('button', { name: /^Reply(?! to | all|,)/ })).toBeVisible();
    await page.keyboard.press('r');
    const writing = composer(page, 'Reply');
    const text = writing.getByRole('textbox', { name: 'Message' });
    await expect(text).toBeFocused();
    await page.keyboard.type('Thursday works.');
    await writing.getByRole('button', { name: 'Show trimmed content' }).click();
    await expect(text).toHaveValue(/^Thursday works\.\n\nOn .+, Ada Lovelace <ada@example\.org> wrote:\n\n> Are you free for lunch on Thursday\?$/);
    await expect(writing.getByRole('button', { name: 'Show trimmed content' })).toHaveCount(0);
    await text.fill(`${await text.inputValue()}\n> Noon?`);
    await writing.getByRole('button', { name: /^Send/ }).click();

    // Drawn in the conversation as it goes, its quote folded as a message's is.
    const mine = reader(page).getByRole('article').last();
    await expect(mine).toContainText('Thursday works.');
    await expect(mine.getByRole('button', { name: 'Show the quoted text' })).toBeVisible();
    await expect(mine).not.toContainText('Are you free');
    await sendNow(page, 'Re: Lunch on Thursday?');
    const { text: sent } = readSent(sift.sent()[0]!.raw);
    expect(sent).toMatch(/wrote:\r\n\r\n> Are you free for lunch on Thursday\?\r\n> Noon\?$/);
    expect(sent.match(/wrote:/g)).toHaveLength(1);
  });

  test('the signature Gmail has for the address it is from is under new mail, faint, a press puts it in the text, and From changes it', async ({
    page,
    sift,
  }) => {
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    const text = writing.getByRole('textbox', { name: 'Message' });
    const signature = writing.getByRole('button', { name: /Lists, example\.org/ });
    // The mailbox's own address has none.
    await expect(writing.getByRole('combobox', { name: 'From' })).toContainText(ME);
    await expect(signature).toHaveCount(0);
    await writing.getByRole('combobox', { name: 'From' }).click();
    await page.getByRole('option', { name: 'me+lists@example.org' }).click();
    await expect(signature).toHaveText('-- \nMe\nLists, example.org');
    await expect(signature).toHaveCSS('color', FAINT);
    await expect(text).toHaveValue('');

    await signature.click();
    await expect(signature).toHaveCount(0);
    await expect(text).toHaveValue('\n\n-- \nMe\nLists, example.org');
    await expect(text).toBeFocused();
    await writing.getByRole('combobox', { name: 'From' }).click();
    await page.getByRole('option', { name: ME, exact: true }).click();
    await expect(text).toHaveValue('\n\n');
    await writing.getByRole('combobox', { name: 'From' }).click();
    await page.getByRole('option', { name: 'me+lists@example.org' }).click();
    await expect(text).toHaveValue('\n\n-- \nMe\nLists, example.org');

    await text.fill('Hello.\n\n-- \nMe, on lists');
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Subject' }).fill('Hello');
    await writing.getByRole('button', { name: /^Send/ }).click();
    await sendNow(page, 'Hello');
    // Edited, it goes as it was edited, once.
    expect(readSent(sift.sent()[0]!.raw).text).toBe('Hello.\r\n\r\n-- \r\nMe, on lists');
  });

  test('a reply carries the signature behind ••• with its quote, and in its conversation the signature is faint', async ({ page, sift }) => {
    await lunchArchived(page, sift);
    const open = reader(page);
    await open.getByRole('button', { name: /^Reply(?! all| to)/ }).click();
    const writing = composer(page, 'Reply');
    await page.keyboard.type('Thursday works.');
    await writing.getByRole('button', { name: 'To Ada Lovelace: show who it goes to' }).click();
    await writing.getByRole('combobox', { name: 'From' }).click();
    await page.getByRole('option', { name: 'me+lists@example.org' }).click();
    await expect(writing.getByRole('button', { name: /Lists, example\.org/ })).toHaveCount(0);
    await writing.getByRole('button', { name: /^Send/ }).click();

    const mine = open.getByRole('article').last();
    await expect(mine.getByText('Thursday works.')).toHaveCSS('color', INK);
    await expect(mine.getByText(/Lists, example\.org/)).toHaveCSS('color', FAINT);
    await sendNow(page, 'Re: Lunch on Thursday?');
    expect(readSent(sift.sent()[0]!.raw).text).toMatch(
      /^Thursday works\.\r\n\r\n-- \r\nMe\r\nLists, example\.org\r\n\r\nOn .+, Ada Lovelace <ada@example\.org> wrote:\r\n\r\n> Are you free for lunch on Thursday\?$/,
    );
    // Gmail's copy, in its place, draws it the same.
    await expect(mine).not.toContainText('Sending…');
    await expect(mine.getByText(/Lists, example\.org/)).toHaveCSS('color', FAINT);
  });

  test('Under mail to several people Reply all is the press, and Reply is on its ▾ and R; to one person, Reply is', async ({ page }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Notes from the review').getByRole('cell').nth(2).click();
    const open = reader(page);
    await open.getByRole('button', { name: /^Reply all(?!,)/ }).click();
    let writing = composer(page, 'Reply to all');
    await expect(writing.getByRole('button', { name: /^To Grace Hopper, reviewer1@example\.net, .+, reviewer12@example\.net: / })).toBeVisible();
    await writing.getByRole('button', { name: 'Discard' }).click();

    await open.getByRole('button', { name: 'Reply to the sender only' }).click();
    await page.getByRole('menuitem', { name: 'Reply' }).click();
    writing = composer(page, 'Reply');
    await expect(writing.getByRole('button', { name: /^To Grace Hopper: / })).toBeVisible();
    await writing.getByRole('button', { name: 'Discard' }).click();
    await expect(writing).toHaveCount(0);
    await page.keyboard.press('r');
    await expect(composer(page, 'Reply')).toBeVisible();
    await composer(page, 'Reply').getByRole('button', { name: 'Discard' }).click();

    await back(page).click();
    await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
    await expect(open.getByRole('button', { name: /^Reply(?! to | all|,)/ })).toBeVisible();
    await expect(open.getByRole('button', { name: /^Reply all(?!,)/ })).toHaveCount(0);
    await expect(open.getByRole('button', { name: 'Reply to the sender only' })).toHaveCount(0);
  });

  test('Reply all and Forward of an earlier message are behind one press on its head', async ({ page }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
    const open = reader(page);
    await open.getByRole('article').first().getByRole('button', { name: 'Reply all, forward and more' }).click();
    await page.getByRole('menuitem', { name: 'Forward' }).click();
    const writing = composer(page, 'Forward');
    await expect(writing.getByText(/^Forwarding Utility’s message, /)).toBeVisible();
    await expect(writing.getByRole('textbox', { name: 'Subject' })).toHaveValue('Fwd: Your May bill');
    await expect(recipients(writing, 'To').input).toBeFocused();
    await param(page, 'compose').toBe('forward');
    await param(page, 'answering').toBe('m13');
  });

  test('Forward quotes the message under what is written, and sends it in the conversation forwarded', async ({ page, sift }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
    await reader(page)
      .getByRole('button', { name: /^Forward/ })
      .click();
    const writing = composer(page, 'Forward');
    await expect(recipients(writing, 'To').input).toBeFocused();
    await expect(writing.getByRole('combobox', { name: 'From' })).toContainText(ME);
    await expect(writing.getByRole('textbox', { name: 'Subject' })).toHaveValue('Fwd: Lunch on Thursday?');
    await page.keyboard.type('grace@example.net');
    await page.keyboard.press('Tab');
    await writing.getByRole('textbox', { name: 'Message' }).focus();
    await page.keyboard.type('Are you free too?');
    await writing.getByRole('button', { name: /^Send/ }).click();

    await sendNow(page, 'Fwd: Lunch on Thursday?');
    const [went] = sift.sent();
    const { headers, text } = readSent(went!.raw);
    expect(headers).toMatchObject({ To: 'grace@example.net', Subject: 'Fwd: Lunch on Thursday?' });
    const asked = sift
      .google()
      .mailboxes.get(went!.mailbox)!
      .all()
      .find((m) => m.id !== went!.id && m.header('subject') === 'Lunch on Thursday?');
    expect(went!.threadId).toBe(asked!.threadId);
    expect(headers['In-Reply-To']).toBe(asked!.header('message-id'));
    expect(text).toMatch(/^Are you free too\?\r\n\r\n---------- Forwarded message ---------\r\nFrom: Ada Lovelace <ada@example\.org>\r\nDate: .+\r\n/);
    expect(text).toContain(`Subject: Lunch on Thursday?\r\nTo: Me <${ME}>\r\n\r\nAre you free for lunch on Thursday?`);
  });

  test('from a mailbox with one address, a forward and an opened reply still say which address they go from', async ({ page }) => {
    await patchJson(page, '**/api/manage*', (state) => ({ ...state, accounts: state.accounts.map((a: object) => ({ ...a, aliases: [] })) }));
    await page.goto('/inbox');
    await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
    await reader(page)
      .getByRole('button', { name: /^Forward/ })
      .click();
    let writing = composer(page, 'Forward');
    await expect(writing.getByRole('group', { name: 'From' })).toHaveText(`From${ME}`);
    await expect(writing.getByRole('combobox', { name: 'From' })).toHaveCount(0);

    await writing.getByRole('button', { name: 'Forward: change it' }).click();
    await page.getByRole('menuitemradio', { name: 'Reply', exact: true }).click();
    writing = composer(page, 'Reply');
    await expect(writing.getByRole('group', { name: 'From' })).toHaveCount(0);
    await writing.getByRole('button', { name: /^To .*: show who it goes to$/ }).click();
    await expect(writing.getByRole('group', { name: 'From' })).toHaveText(`From${ME}`);
  });

  test('a reply turns into a forward or a reply to all with what was written, and its subject and the files it answers can go with it', async ({
    page,
    sift,
  }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Notes from the review').getByRole('cell').nth(2).click();
    await reader(page)
      .getByRole('button', { name: /^Reply(?! all)/ })
      .first()
      .click();
    let writing = composer(page, 'Reply');
    await expect(writing.getByRole('textbox', { name: 'Message' })).toBeFocused();
    await page.keyboard.type('Thanks for these.');

    await writing.getByRole('button', { name: 'Reply: change it' }).click();
    await page.getByRole('menuitemradio', { name: 'Forward' }).click();
    writing = composer(page, 'Forward');
    await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue(/^Thanks for these\.\n\n---------- Forwarded message/);
    await expect(writing.getByRole('list', { name: 'Attachments' }).getByRole('listitem')).toHaveText([/review-notes\.pdf/]);

    await writing.getByRole('button', { name: 'Forward: change it' }).click();
    await page.getByRole('menuitemradio', { name: 'Reply to all' }).click();
    writing = composer(page, 'Reply to all');
    await expect(writing.getByRole('textbox', { name: 'Message' })).toHaveValue('Thanks for these.');
    await expect(writing.getByRole('list', { name: 'Attachments' })).toHaveCount(0);

    await writing.getByRole('button', { name: 'Reply to all: change it' }).click();
    await page.getByRole('menuitem', { name: 'Edit subject' }).click();
    const subject = writing.getByRole('textbox', { name: 'Subject' });
    await expect(subject).toHaveValue('Re: Notes from the review');
    await subject.fill('Review notes, with mine');
    await writing.getByRole('button', { name: 'Reply to all: change it' }).click();
    await page.getByRole('menuitemradio', { name: 'Include original attachments' }).click();
    await expect(writing.getByRole('list', { name: 'Attachments' }).getByRole('listitem')).toHaveText([/review-notes\.pdf/]);
    await writing.getByRole('button', { name: /^Send/ }).click();
    await sendNow(page, 'Review notes, with mine');
    const { headers } = readSent(sift.sent()[0]!.raw);
    expect(headers['Subject']).toBe('Review notes, with mine');
    expect(sift.sent()[0]!.raw).toContain(`filename*=UTF-8''review-notes.pdf`);
  });

  test('Reply all pressed on a message with a reply begun goes to everyone, with what was written, and a discarded one does not come back', async ({
    page,
  }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Notes from the review').getByRole('cell').nth(2).click();
    const open = reader(page);
    const everyone = /^To Grace Hopper, reviewer1@example\.net, .+, reviewer12@example\.net: /;
    const saved = () => page.waitForResponse((r) => r.url().includes('/api/mail/drafts/save') && r.ok());
    const answer = async (name: 'Reply' | 'Reply all') => {
      if (name === 'Reply')
        return open
          .getByRole('article')
          .first()
          .getByRole('button', { name: /^Reply to / })
          .click();
      await open.getByRole('button', { name: 'Reply all, forward and more' }).click();
      await page.getByRole('menuitem', { name }).click();
    };

    await answer('Reply');
    const one = composer(page, 'Reply');
    let kept = saved();
    await one.getByRole('textbox', { name: 'Message' }).fill('Thanks for these.');
    await kept;
    kept = saved();
    await answer('Reply all');
    const all = composer(page, 'Reply to all');
    await expect(all.getByRole('textbox', { name: 'Message' })).toHaveValue('Thanks for these.');
    await expect(all.getByRole('button', { name: everyone })).toBeVisible();
    await kept;

    // Kept as a reply to all, so the conversation opens on one.
    await page.goto('/inbox');
    await inboxRow(page, 'Notes from the review').getByRole('cell').nth(2).click();
    await expect(all.getByRole('button', { name: everyone })).toBeVisible();
    await answer('Reply');
    await expect(one.getByRole('button', { name: /^To Grace Hopper: / })).toBeVisible();

    // Mild has not answered the discard yet.
    await page.route('**/api/mail/drafts/remove', () => {});
    await one.getByRole('button', { name: 'Discard' }).click();
    await answer('Reply all');
    await expect(all.getByRole('textbox', { name: 'Message' })).toHaveValue('');
    await expect(all.getByRole('button', { name: everyone })).toBeVisible();
  });

  test('a chip is edited by a double press, and dragged from one line to another', async ({ page }) => {
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    const to = recipients(writing, 'To');
    await to.input.fill('ada@example.org, grace@example.net,');
    await to.chip('ada@example.org').getByRole('button', { name: 'ada@example.org', exact: true }).dblclick();
    await expect(to.input).toHaveValue('ada@example.org');
    await expect(to.input).toBeFocused();
    await page.keyboard.press('Backspace');
    await page.keyboard.type('g, ');
    await expect(to.chip('ada@example.org')).toBeVisible();

    await writing.getByRole('button', { name: 'Cc', exact: true }).click();
    const cc = recipients(writing, 'Cc');
    await to.chip('grace@example.net').dragTo(cc.input);
    await expect(cc.chip('grace@example.net')).toBeVisible();
    await expect(to.chips).toHaveCount(1);
  });

  test('Forward carries the message’s files, and one taken off stays behind', async ({ page, sift }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Notes from the review').getByRole('cell').nth(2).click();
    await reader(page)
      .getByRole('button', { name: /^Forward/ })
      .click();
    const writing = composer(page, 'Forward');
    const files = writing.getByRole('list', { name: 'Attachments' });
    await expect(files.getByRole('listitem')).toHaveText([/review-notes\.pdf/]);
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('button', { name: /^Send/ }).click();
    await sendNow(page, 'Fwd: Notes from the review');
    expect(sift.sent()[0]!.raw).toContain(`filename*=UTF-8''review-notes.pdf`);

    await openArchived(page, 'Notes from the review');
    await reader(page)
      .getByRole('button', { name: /^Forward/ })
      .click();
    await files.getByRole('button', { name: 'Remove review-notes.pdf' }).click();
    await expect(files).toHaveCount(0);
    await recipients(writing, 'To').input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    await writing.getByRole('button', { name: /^Send/ }).click();
    await expect(writing).toHaveCount(0);
    await sendNow(page, 'Fwd: Notes from the review');
    await expect.poll(() => sift.sent().length).toBe(2);
    expect(sift.sent()[1]!.raw).not.toContain('review-notes.pdf');
  });

  test('on a phone each line’s name is level with the first of what it holds, and a file sits with the envelope over the text', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    const to = recipients(writing, 'To');
    await to.input.fill('ada@example.org');
    await page.keyboard.press('Tab');
    const middle = (box: { y: number; height: number }) => box.y + box.height / 2;
    const [label, chip, cc] = [
      await boxOf(writing.getByRole('group', { name: 'To' }).getByText('To', { exact: true })),
      await boxOf(to.chip('ada@example.org')),
      await boxOf(writing.getByRole('button', { name: 'Cc', exact: true })),
    ];
    expect(Math.abs(middle(label) - middle(chip))).toBeLessThan(3);
    expect(Math.abs(middle(cc) - middle(chip))).toBeLessThan(3);
    const picked = page.waitForEvent('filechooser');
    await writing.getByRole('button', { name: 'Attach files' }).click();
    await (await picked).setFiles({ name: 'roof.pdf', mimeType: 'application/pdf', buffer: Buffer.from('%PDF-1.4 roof') });
    const files = writing.getByRole('list', { name: 'Attachments' });
    await expect(files.getByRole('listitem')).toHaveText(['roof.pdf13 bytes']);
    expect((await boxOf(files)).y).toBeGreaterThan((await boxOf(writing.getByRole('textbox', { name: 'Subject' }))).y);
    expect((await boxOf(files)).y).toBeLessThan((await boxOf(writing.getByRole('textbox', { name: 'Message' }))).y);
  });

  test('on a phone Inbox has the press that writes, it covers the screen, the keyboard is for addresses, and nothing scrolls sideways', async ({ page }) => {
    await page.setViewportSize(PHONE);
    await page.goto('/inbox');
    await compose(page).click();
    const writing = composer(page, 'New message');
    const to = recipients(writing, 'To').input;
    await expect(to).toHaveAttribute('inputmode', 'email');
    await expect(to).toHaveAttribute('autocapitalize', 'off');
    await expect(to).toHaveAttribute('autocorrect', 'off');
    await to.fill('someone.with.a.very.long.address@a-long-domain.example.com');
    await page.keyboard.press('Enter');
    await expect(writing.getByRole('button', { name: /^Send/ })).toBeEnabled();
    await sideScroll(page).toBe(0);
    expect((await boxOf(writing)).width).toBe(PHONE.width);
  });
});

test('with Inbox off, nothing offers to write mail', async ({ page }) => {
  await page.goto('/?compose=new');
  await expect(reviewRows(page).first()).toBeVisible();
  await page.keyboard.press('c');
  await expect(compose(page)).toHaveCount(0);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(toasts(page).getByRole('dialog')).toHaveCount(0);
});
