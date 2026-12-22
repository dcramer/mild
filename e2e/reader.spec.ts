import { readFileSync } from 'node:fs';
import { ruleDialog } from './rule.ts';
import { expect, test, PHONE } from './fixture.ts';
import { boxOf, pointAt, query, scrolled, sideScroll, tooltip } from './wait.ts';
import { row } from './parts.ts';
import { addressed, back, openMessage, reader, readerHeading } from './reader.ts';
import { forReviewLink, sections } from './navigation.ts';
import { dismiss, failureToast, toast } from './toast.ts';
import { composer } from './composer.ts';
import { settings } from './settings.ts';
import { ME } from './mailboxes.ts';
import { inboxRow, inboxSearch } from './inbox.ts';

test.describe('The reader, from For review', () => {
  test('opens in the list’s place, inside the frame, and Back returns to the list on the row it showed', async ({ page }) => {
    await page.goto('/');
    await openMessage(page, 'Lunch on Thursday?');
    await expect(page.getByRole('heading', { name: 'For review', level: 1 })).toHaveCount(0);
    await expect(sections(page)).toBeVisible();
    await expect(reader(page).getByText('2 of 12')).toBeVisible();

    await back(page).click();
    await expect(reader(page)).toHaveCount(0);
    await query(page).toBe('');
    await expect(row(page, 'Lunch on Thursday?')).toBeFocused();
  });

  test('says what Mild saw, the sender, and the history beside the message', async ({ page }) => {
    await page.goto('/');
    const open = await openMessage(page, 'Winter sale starts now');
    await expect(open.getByRole('complementary')).toContainText('What Mild saw');
    await expect(open.getByRole('complementary').getByRole('heading', { name: 'Store', level: 2 })).toBeVisible();
    await expect(open.getByRole('complementary').getByText(/^History · \d+$/)).toBeVisible();
    // What Mild thinks is in the toolbar, as Inbox's reader has it, over the subject; its reason waits for Why.
    expect((await boxOf(open.getByRole('combobox', { name: 'What this message is' }))).y).toBeLessThan(
      (await boxOf(open.getByRole('heading', { level: 1 }))).y,
    );
    await open.getByRole('button', { name: 'Why' }).click();
    await expect(page.getByRole('dialog').getByText('Marketing: synthetic: a sale sent to a list').first()).toBeVisible();
    await page.keyboard.press('Escape');
    // The message and the column sit side by side.
    const message = await boxOf(open.getByText('Up to half off.'));
    const column = await boxOf(open.getByRole('complementary'));
    expect(column.x).toBeGreaterThan(message.x + message.width);
  });

  test('agreeing is one press, and goes back to the list, on the row that took its place', async ({ page }) => {
    await page.goto('/');
    const open = await openMessage(page, 'Winter sale starts now');
    await open.getByRole('button', { name: 'Agree: Marketing' }).click();
    await expect(toast(page, 'Winter sale starts now')).toBeVisible();
    await expect(forReviewLink(page)).toHaveAccessibleName('For review 11');
    await expect(reader(page)).toHaveCount(0);
    await expect(row(page, 'Winter sale starts now')).toHaveCount(0);
    await expect(row(page, 'Disk 91% full on db-2')).toBeFocused();
  });
});

test.describe('The reader, after a pass with Mild on', () => {
  test.use({ variant: 'on' });

  test('names the labels each change in Gmail added and removed, as Gmail shows them', async ({ page }) => {
    await page.goto('/activity');
    const open = await openMessage(page, 'Widgets, part three');
    await open.getByText(/^History · \d+$/).click();
    const archived = open.getByRole('listitem').filter({ hasText: 'Archived in Gmail' });
    await expect(archived).toContainText('Addedmild/newsletters');
    await expect(archived).toContainText('RemovedInbox');
    await expect(archived).not.toContainText('Label_');
  });
});

test.describe('The reader, from Inbox', () => {
  test.use({ variant: 'inbox' });

  test('names the mailbox a message came to while there is more than one, and Cc on a row of its own', async ({ page }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Notes from the review').getByRole('cell').nth(2).click();
    await expect(addressed(reader(page), 'To')).toHaveText(ME);
    await expect(addressed(reader(page), 'Cc')).toHaveText(/^reviewer1@example\.net, .* and 9 more$/);

    await page.goto('/inbox?settings=1');
    await settings(page).getByRole('button', { name: 'Remove me@work.example.org' }).click();
    const confirm = page.getByRole('dialog', { name: 'Remove me@work.example.org' });
    await confirm.getByRole('textbox', { name: 'Type me@work.example.org to confirm' }).fill('me@work.example.org');
    await confirm.getByRole('button', { name: 'Remove mailbox' }).click();
    await expect(confirm).toHaveCount(0);
    await page.goto('/inbox');
    await inboxRow(page, 'Your order has shipped').getByRole('cell').nth(2).click();
    await expect(readerHeading(page, 'Your order has shipped')).toBeVisible();
    // Mail to the one mailbox left, and to no one else, says nothing of whom it went to.
    await expect(reader(page).getByRole('article').getByRole('term')).toHaveCount(0);
  });

  test('the bar is icons, each saying what it does and its key when pointed at', async ({ page }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
    await expect(readerHeading(page, 'Your March bill')).toBeVisible();
    await pointAt(reader(page).getByRole('button', { name: 'Archive', exact: true }));
    await expect(tooltip(page)).toHaveText('Archive⇧E');
    await pointAt(reader(page).getByRole('button', { name: 'Back to Inbox' }));
    await expect(tooltip(page)).toHaveText('Back to Inboxesc');
  });

  // Short enough to scroll; under 480 tall is the phone's layout.
  for (const [where, viewport, at] of [
    ['under the search', { width: 1440, height: 520 }, 54],
    ['on a phone', { width: PHONE.width, height: 400 }, 4],
  ] as const)
    test(`opened from down the list it starts at its top, and its bar stays there as the conversation scrolls, ${where}`, async ({ page }) => {
      await page.setViewportSize(viewport);
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: 'Your March bill' }).getByText('Your March bill').filter({ visible: true }).click();
      const open = reader(page);
      const heading = readerHeading(page, 'Your March bill');
      await expect(heading).toBeVisible();
      await expect(open.getByLabel('Loading')).toHaveCount(0);

      await scrolled(page).toBe(0);

      await page.mouse.move(viewport.width / 2, 300);
      await page.mouse.wheel(0, 150);
      await scrolled(page).toBe(150);
      await expect(heading).not.toBeInViewport();
      expect((await boxOf(back(page))).y).toBeCloseTo(at, 0);
      await expect(inboxSearch(page)).toHaveCount(where === 'on a phone' ? 0 : 1);
      // Pressed, not only seen: nothing of the mail is over it.
      await back(page).click();
      await expect(open).toHaveCount(0);
    });

  test('Spam and Block sender in the bar take the conversation out with Undo, and go back to the list', async ({ page, sift }) => {
    await page.goto('/inbox');
    const sale = inboxRow(page, 'Winter sale starts now');
    const id = (await sale.getAttribute('data-holds'))!.split('/')[1]!;
    await inboxRow(page, '48 hours only: 30% off').getByRole('cell').nth(2).click();
    await expect(readerHeading(page, '48 hours only: 30% off')).toBeVisible();
    await reader(page).getByRole('button', { name: 'Spam', exact: true }).click();
    await expect(toast(page, '48 hours only: 30% off')).toContainText('Marked spam');
    await expect(reader(page)).toHaveCount(0);

    await page.goto('/inbox');
    await inboxRow(page, 'Winter sale starts now').getByRole('cell').nth(2).click();
    await expect(readerHeading(page, 'Winter sale starts now')).toBeVisible();
    await reader(page).getByRole('button', { name: 'Block sender' }).click();
    await dismiss(page, 'Winter sale starts now');
    await expect(reader(page)).toHaveCount(0);
    await expect.poll(() => sift.google().mailbox(ME).labelsOf(id)).toContain('SPAM');
  });

  test('a rule is made from what the message is: Make a rule… is last in its list, and opens the rule dialog', async ({ page }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
    const open = reader(page);
    await expect(readerHeading(page, 'Your March bill')).toBeVisible();
    // The bar has none of its own: the one press is beside the conversation, under where the sender stands.
    await expect(open.getByRole('button', { name: 'Make a rule…' })).toHaveCount(1);
    await expect(open.getByRole('complementary').getByRole('button', { name: 'Make a rule…' })).toBeVisible();
    await open.getByRole('combobox', { name: 'What this message is' }).click();
    await expect(page.getByRole('option').last()).toHaveText('Make a rule…');
    await page.getByRole('option', { name: 'Make a rule…' }).click();
    await expect(ruleDialog(page)).toBeVisible();
  });

  test('J and K step through the conversations, with where it is, and Escape returns to the row last shown', async ({ page }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'This week in widgets').getByRole('cell').nth(2).click();
    const open = reader(page);
    await expect(readerHeading(page, 'This week in widgets')).toBeVisible();
    await expect(open.getByText('1 of 19')).toBeVisible();
    await expect(open.getByRole('button', { name: 'Previous' })).toBeDisabled();
    // Beside it, its sender.
    await expect(open.getByRole('complementary').getByRole('heading', { name: 'Weekly Digest', level: 2 })).toBeVisible();

    await page.keyboard.press('j');
    await expect(readerHeading(page, 'Widgets, part two')).toBeVisible();
    await expect(open.getByText('2 of 19')).toBeVisible();
    await page.keyboard.press('j');
    await expect(readerHeading(page, 'Your order has shipped')).toBeVisible();
    await page.keyboard.press('k');
    await expect(readerHeading(page, 'Widgets, part two')).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(open).toHaveCount(0);
    await query(page).toBe('');
    await expect(inboxRow(page, 'Widgets, part two')).toBeFocused();
  });

  test('a conversation reads down the page: its unread start open, a folded one opens beside them, and a press on an open one’s head folds it', async ({
    page,
  }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
    const open = reader(page);
    const opened = open.getByRole('article');
    const folded = open.getByRole('button', { name: /^Utility/, expanded: false });
    await expect(opened).toHaveCount(3);
    await expect(opened.getByText('Your bill is ready.', { exact: true })).toHaveCount(3);

    await opened.first().getByRole('button', { name: 'Fold the message from Utility' }).click();
    await expect(opened).toHaveCount(2);
    await expect(folded).toHaveCount(1);
    await opened.first().getByRole('button', { name: 'Fold the message from Utility' }).click();
    await expect(opened).toHaveCount(1);
    await folded.first().click();
    await expect(opened).toHaveCount(2);
    await expect(folded).toHaveCount(1);

    // Read now, it opens again on its newest alone.
    await page.keyboard.press('Escape');
    await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
    await expect(opened).toHaveCount(1);
    await expect(folded).toHaveCount(2);
    expect((await boxOf(folded.last())).y).toBeLessThan((await boxOf(opened)).y);
  });

  test('draws a conversation the copy holds at once, its text following as its newest message arrives', async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    await page.route(/\/api\/message\?/, async (route) => {
      await held;
      await route.continue();
    });
    await page.goto('/inbox');
    await inboxRow(page, 'Your March bill').getByRole('cell').nth(2).click();
    const arriving = page.getByRole('region', { name: 'Your March bill' });
    await expect(arriving.getByRole('heading', { name: 'Your March bill', level: 1 })).toBeVisible();
    await expect(arriving.getByRole('article')).toHaveCount(3);
    await expect(arriving.getByText('Your bill is ready.', { exact: true })).toHaveCount(0);

    release();
    await expect(reader(page).getByRole('article').getByText('Your bill is ready.', { exact: true })).toHaveCount(3);
  });

  test('lists a message’s files under it, each saved with its own name as it is pressed', async ({ page }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Notes from the review').getByRole('cell').nth(2).click();
    const files = reader(page).getByRole('list', { name: 'Attachments' });
    await expect(files.getByRole('listitem')).toHaveText([/review-notes\.pdf\s*18 bytes/]);

    const saving = page.waitForEvent('download');
    await files.getByRole('button', { name: 'Download review-notes.pdf' }).click();
    const saved = await saving;
    expect(saved.suggestedFilename()).toBe('review-notes.pdf');
    expect(readFileSync(await saved.path(), 'utf8')).toBe('%PDF-1.4 synthetic');
  });

  test('marks a conversation with files in the list, and draws the picture a letter carries without listing it', async ({ page }) => {
    await page.goto('/inbox');
    await expect(inboxRow(page, 'Notes from the review')).toContainText('Has attachments');
    await expect(inboxRow(page, 'Lunch on Thursday?')).not.toContainText('Has attachments');

    await inboxRow(page, 'Re: Fix the release script (#412)').getByRole('cell').nth(2).click();
    const picture = page.frameLocator('iframe[title="Re: Fix the release script (#412)"]').getByRole('img', { name: 'The whiteboard' });
    await expect(picture).toHaveAttribute('src', /^data:image\/png;base64,/);
    // Loaded, not only named.
    await expect(picture).toHaveJSProperty('naturalWidth', 1);
    await expect(reader(page).getByRole('list', { name: 'Attachments' })).toHaveCount(0);
  });

  test.describe('a file Gmail no longer has', () => {
    test.use({ allow: ['status of 400'] });

    test('says why it could not be saved', async ({ page }) => {
      await page.route(/\/api\/message\/file\?/, (route) =>
        route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'review-notes.pdf is no longer in this message in Gmail.' }),
        }),
      );
      await page.goto('/inbox');
      await inboxRow(page, 'Notes from the review').getByRole('cell').nth(2).click();
      await reader(page).getByRole('button', { name: 'Download review-notes.pdf' }).click();
      await expect(failureToast(page, 'Could not download review-notes.pdf')).toContainText('review-notes.pdf is no longer in this message in Gmail.');
    });
  });

  test('the sender’s name over the message goes to their page', async ({ page }) => {
    await page.goto('/inbox');
    await inboxRow(page, 'Lunch on Thursday?').getByRole('cell').nth(2).click();
    await reader(page).getByRole('article').getByRole('link', { name: 'Ada Lovelace', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Ada Lovelace', level: 1 })).toBeVisible();
    await expect(reader(page)).toHaveCount(0);
  });

  test.describe('on a phone', () => {
    test.use({ viewport: PHONE });

    test('reads top to bottom: the bar with what the message is, the title, the conversation; nothing wraps or scrolls sideways', async ({ page }) => {
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: 'Your March bill' }).click();
      const open = reader(page);
      // An open message's text arrives after the conversation, and is shorter than the rows standing in for it. The
      // reader is found by what the message is, which comes with the conversation: before that, no rows are found because no reader is.
      await expect(readerHeading(page, 'Your March bill')).toBeVisible();
      await expect(open.getByLabel('Loading')).toHaveCount(0);
      const title = await boxOf(readerHeading(page, 'Your March bill'));
      const answer = await boxOf(open.getByRole('combobox', { name: 'What this message is' }));
      const first = await boxOf(open.getByRole('article').first());
      expect(answer.y).toBeLessThan(title.y);
      expect(title.y).toBeLessThan(first.y);

      // The bar, with what the message is in it, and each message's head each keep to one line.
      const backTo = await boxOf(open.getByRole('button', { name: 'Back to Inbox' }));
      const why = await boxOf(open.getByRole('button', { name: 'Why' }));
      const next = await boxOf(open.getByRole('button', { name: 'Next' }));
      for (const one of [answer, why, next]) expect(one.y + one.height / 2).toBeCloseTo(backTo.y + backTo.height / 2, 0);
      const head = open.getByRole('article').first();
      const sender = await boxOf(head.getByRole('link', { name: 'Utility', exact: true }));
      const more = await boxOf(head.getByRole('button', { name: 'Reply all, forward and more' }));
      expect(more.y + more.height / 2).toBeCloseTo(sender.y + sender.height / 2, 0);
      await sideScroll(page).toBe(0);

      // Answering an earlier message, the box at the foot still fits the screen.
      await head.getByRole('button', { name: 'Reply to Utility' }).click();
      await expect(composer(page, 'Reply').getByText(/^Replying to Utility, /)).toBeVisible();
      await sideScroll(page).toBe(0);
    });

    test('Why opens a sheet up from the bottom of the screen, which Escape puts away', async ({ page }) => {
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: 'Your March bill' }).click();
      await reader(page).getByRole('button', { name: 'Why' }).click();
      const sheet = page.getByRole('dialog', { name: 'Why' });
      await expect(sheet).toContainText('Mild said');
      const box = await boxOf(sheet);
      expect(box.y + box.height).toBeCloseTo(PHONE.height, 0);
      expect(box.width).toBe(PHONE.width);
      await page.keyboard.press('Escape');
      await expect(sheet).toHaveCount(0);
      await expect(readerHeading(page, 'Your March bill')).toBeVisible();
    });

    test('has its presses along the bottom of the screen, put away while the reply box is open', async ({ page }) => {
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: 'Lunch on Thursday?' }).click();
      const open = reader(page);
      await expect(readerHeading(page, 'Lunch on Thursday?')).toBeVisible();
      // One of each, and none at the top or under the conversation.
      await expect(open.getByRole('button', { name: /^(Archive|Mute|Label|Unread|Mark unread|Reply|Reply all|Forward)$/ })).toHaveText([
        'Archive',
        'Mute',
        'Label',
        'Reply',
      ]);
      const [archive, mute, label, reply] = await Promise.all(
        ['Archive', 'Mute', 'Label', 'Reply'].map((name) => boxOf(open.getByRole('button', { name, exact: true }))),
      );
      for (const press of [archive!, mute!, label!, reply!]) {
        expect(press.y + press.height).toBeCloseTo(PHONE.height, 0);
        expect(press.height).toBeGreaterThanOrEqual(44);
      }
      expect(archive!.x + archive!.width).toBeLessThanOrEqual(mute!.x);
      expect(mute!.x + mute!.width).toBeLessThanOrEqual(label!.x);
      expect(label!.x + label!.width).toBeLessThanOrEqual(reply!.x);

      await open.getByRole('button', { name: 'Reply', exact: true }).click();
      await expect(composer(page, 'Reply')).toBeVisible();
      await expect(open.getByRole('button', { name: 'Archive', exact: true })).toBeHidden();
      await expect(open.getByRole('button', { name: 'Label', exact: true })).toBeHidden();

      await composer(page, 'Reply').getByRole('button', { name: 'Discard' }).click();
      await expect(open.getByRole('button', { name: 'Archive', exact: true })).toBeVisible();
    });

    test('to several people, has Reply all at the bottom, and Reply and Forward on its ▴', async ({ page }) => {
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: 'Notes from the review' }).click();
      const open = reader(page);
      const all = open.getByRole('button', { name: 'Reply all', exact: true });
      const other = open.getByRole('button', { name: 'Reply or forward' });
      const [press, more] = await Promise.all([boxOf(all), boxOf(other)]);
      expect(press.y + press.height).toBeCloseTo(PHONE.height, 0);
      expect(more.y + more.height).toBeCloseTo(PHONE.height, 0);
      expect(press.x + press.width).toBeLessThanOrEqual(more.x);
      await all.click();
      await expect(composer(page, 'Reply to all')).toBeVisible();
      await composer(page, 'Reply to all').getByRole('button', { name: 'Discard' }).click();

      await other.click();
      await expect(page.getByRole('menuitem')).toHaveText(['Reply', 'Forward']);
      await page.getByRole('menuitem', { name: 'Reply' }).click();
      await expect(composer(page, 'Reply')).toBeVisible();
    });

    test('Label opens a sheet of every label; the pick is saved as the dropdown saves it, and the conversation stays', async ({ page }) => {
      await page.goto('/inbox');
      await page.getByRole('row').filter({ hasText: 'Lunch on Thursday?' }).click();
      const open = reader(page);
      await open.getByRole('button', { name: 'Label', exact: true }).click();
      const sheet = page.getByRole('dialog', { name: 'Ada Lovelace' });
      await sheet.getByRole('button', { name: 'Cancel' }).click();
      await expect(sheet).toHaveCount(0);

      await open.getByRole('button', { name: 'Label', exact: true }).click();
      await sheet.getByRole('button', { name: /^Personal/ }).click();
      await expect(sheet).toHaveCount(0);
      await expect(open.getByRole('combobox', { name: 'What this message is' })).toHaveText('Personal');
      await expect(readerHeading(page, 'Lunch on Thursday?')).toBeVisible();
    });
  });
});

test.describe('The reader, from For review on a phone', () => {
  test.use({ viewport: PHONE });

  test('puts what Mild saw and the sender under the message, and nothing scrolls sideways', async ({ page }) => {
    await page.goto('/');
    await page.getByRole('row').filter({ hasText: 'Winter sale starts now' }).click();
    const open = reader(page);
    const message = await boxOf(open.getByText('Up to half off.'));
    const column = await boxOf(open.getByRole('complementary'));
    expect(column.y).toBeGreaterThan(message.y);
    await sideScroll(page).toBe(0);
  });
});

test.describe('A long conversation', () => {
  // The seed has none that long; the specimen's has seven messages. Its mail frame, below it, runs nothing, and says so.
  test.use({ allow: ["Blocked script execution in 'about:blank'"] });

  test('folds its middle into one row, which opens all of it', async ({ page }) => {
    await page.goto('/system');
    await page.getByRole('button', { name: 'Open a message' }).click();
    const conversation = page.getByRole('region', { name: 'Lunch on Thursday?' });
    const folded = conversation.getByRole('button', { name: /^(Ada|me|Grace)/, expanded: false });
    await expect(folded).toHaveCount(2);
    await conversation.getByRole('button', { name: '4 more' }).click();
    await expect(folded).toHaveCount(6);
    await expect(conversation.getByRole('article')).toHaveCount(1);
  });

  test('sets each message beside its sender’s initial', async ({ page }) => {
    await page.goto('/system');
    await page.getByRole('button', { name: 'Open a message' }).click();
    const message = page.getByRole('region', { name: 'Lunch on Thursday?' }).getByRole('article');
    const initial = message.locator('[data-avatar]');
    await expect(initial).toHaveText('A');
    const text = message.getByText('Noon it is. I will bring the plans.');
    const gutter = await boxOf(initial);
    expect((await boxOf(text)).x).toBeGreaterThan(gutter.x + gutter.width);
  });

  test('centres the sender’s initial on their name and the To line, with Cc under it', async ({ page }) => {
    await page.goto('/system');
    await page.getByRole('button', { name: 'Open a message' }).click();
    const message = page.getByRole('region', { name: 'Lunch on Thursday?' }).getByRole('article');
    const initial = await boxOf(message.locator('[data-avatar]'));
    const name = await boxOf(message.getByRole('link', { name: 'Ada Lovelace' }));
    const to = await boxOf(addressed(message, 'To'));
    const middle = (name.y + to.y + to.height) / 2;
    expect(Math.abs(initial.y + initial.height / 2 - middle)).toBeLessThanOrEqual(2);
    expect((await boxOf(addressed(message, 'Cc'))).y).toBeGreaterThanOrEqual(initial.y + initial.height);
  });
});

test.describe('On a phone, a message', () => {
  test.use({ viewport: PHONE });

  test('takes the width under its sender’s initial', async ({ page }) => {
    await page.goto('/');
    const open = await openMessage(page, 'Notes from the review');
    const text = await boxOf(open.getByText('Attached are my notes.'));
    expect(Math.abs(text.x - (await boxOf(open.getByRole('article').locator('[data-avatar]'))).x)).toBeLessThanOrEqual(1);
  });
});
