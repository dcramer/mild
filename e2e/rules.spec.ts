import type { Request } from '@playwright/test';
import { addCondition, addRule, fact, openRule, removeQuestion, removeRule, ruleDialog, ruleId, rulePanel, ruleRows, writeRule } from './rule.ts';
import { expect, test, PHONE } from './fixture.ts';
import { param, path, pointAt, query, tooltip } from './wait.ts';
import { row } from './parts.ts';
import { back, reader, readerHeading } from './reader.ts';
import { forReviewLink } from './navigation.ts';
import { toast } from './toast.ts';
import { throughChatGPT } from './network.ts';
import { settingsActive } from './settings.ts';
import { ME, WORK } from './mailboxes.ts';

test.describe('Rules', () => {
  test('a label is named with its tag, on Rules, Labels and a sender’s page, and Leave in inbox, which is not one, without', async ({ page }) => {
    const tagged = (where: ReturnType<typeof page.locator>, name: string) =>
      where.getByText(name, { exact: true }).locator('xpath=..').locator('svg.lucide-tag');
    await page.goto('/rules');
    await expect(tagged(ruleRows(page).filter({ hasText: 'orders@shop.example.com' }), 'Receipts')).toBeVisible();
    await page.goto('/labels');
    await expect(tagged(page.getByRole('main'), 'Personal')).toBeVisible();
    await expect(page.getByRole('main').getByText('Leave in inbox', { exact: true })).toBeVisible();
    await expect(tagged(page.getByRole('main'), 'Leave in inbox')).toHaveCount(0);
    await page.goto('/sender/orders%40shop.example.com');
    await expect(tagged(page.getByRole('link', { name: 'Mail from orders@shop.example.com is Receipts' }), 'Receipts')).toBeVisible();
  });

  test('a rule written by hand opens on its panel, and takes the mail it covers off For review', async ({ page }) => {
    await page.goto('/rules');
    await page.getByRole('button', { name: 'Add a rule' }).click();
    const dialog = ruleDialog(page);
    await expect(dialog.getByRole('textbox', { name: 'What should it do?' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Fill in the rule' })).toBeDisabled();

    await dialog.getByRole('button', { name: 'Write it yourself' }).click();
    const add = dialog.getByRole('button', { name: 'Add rule', exact: true });
    await expect(add).toBeDisabled();
    await expect(dialog.getByRole('combobox', { name: 'Condition 1' })).toContainText('from');
    await expect(dialog.getByRole('combobox', { name: 'Label it as' })).toContainText('No label, just act');
    await expect(dialog.getByRole('combobox', { name: 'What happens to it' })).toContainText('Archive');
    // Said before anything is typed there: the cost is why to leave it empty.
    await expect(dialog.getByText('A model checks this, one call per message the rule matches.')).toBeVisible();
    // What is typed is set as what is chosen beside it.
    await expect(dialog.getByRole('combobox', { name: 'Condition 1' })).toHaveCSS('font-size', '14px');
    await expect(dialog.getByRole('combobox', { name: 'Value 1' })).toHaveCSS('font-size', '14px');

    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('deals@promo.example.com');
    await expect(dialog.getByText('Only this address.')).toBeVisible();
    await expect(add).toBeEnabled();
    await addRule(dialog);

    await expect(dialog).toHaveCount(0);
    const opened = rulePanel(page, 'deals@promo.example.com');
    await expect(fact(opened, 'Then')).toHaveText('Archive');
    await expect(fact(opened, 'Matched, 30 days')).toHaveText('1');
    await expect(fact(opened, 'All time')).toHaveText('1');
    await expect(opened.getByRole('cell', { name: '48 hours only: 30% off' })).toBeVisible();
    await path(page).toMatch(/^\/rules\/r-/);

    await opened.getByRole('button', { name: 'Close' }).click();
    await expect(opened).toHaveCount(0);
    await path(page).toBe('/rules');
    await query(page).toBe('');
    // Sorted by use, the new rule has caught Deals and the Spam rule below it has not.
    await expect(ruleRows(page)).toHaveCount(5);
    const rules = await ruleRows(page).allTextContents();
    const first = (text: string) => rules.findIndex((rule) => rule.startsWith(text));
    expect(first('deals@promo.example.com')).toBeLessThan(first('anyone at promo.example.com'));

    await forReviewLink(page).click();
    await expect(forReviewLink(page)).toHaveAccessibleName('For review 11');
    await expect(row(page, 'Notes from the review')).toBeVisible();
    await expect(row(page, '48 hours only: 30% off')).toHaveCount(0);
  });

  test('heads its figures, says the exact time when pointed at, and costs a rule a model checks', async ({ page }) => {
    await page.goto('/rules');
    const head = (name: string) => page.getByRole('main').getByRole('columnheader', { name, exact: true });
    await expect(head('Decisions')).toBeVisible();
    await expect(head('Decisions')).toHaveCSS('text-transform', 'uppercase');
    await expect(head('Last used')).toBeVisible();
    // No rule has a condition for a model to check, so nothing here costs anything.
    await expect(head('Cost 30D')).toHaveCount(0);

    const news = ruleRows(page).filter({ hasText: 'anyone at news.example.com' });
    await pointAt(news.getByText(/^(just now|\d+ min ago)$/));
    await expect(tooltip(page)).toHaveText(/^[A-Z][a-z]{2} \d{1,2}, \d{4}, \d{1,2}:\d{2} [AP]M$/);

    const dialog = await writeRule(page);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('deals@promo.example.com');
    await dialog.getByRole('combobox', { name: 'Label it as' }).click();
    await page.getByRole('option', { name: 'Marketing' }).click();
    await dialog.getByRole('textbox', { name: 'Only when it is, in your words' }).fill('a sale that ends today');
    await addRule(dialog);
    const opened = rulePanel(page, 'deals@promo.example.com');
    await expect(fact(opened, 'Cost, 30 days')).toHaveText('$0');
    await expect(opened.getByText('0 messages checked', { exact: true })).toBeVisible();
    await opened.getByRole('button', { name: 'Close' }).click();

    await expect(head('Cost 30D')).toBeVisible();
    const deals = ruleRows(page).filter({ hasText: 'deals@promo.example.com' });
    await pointAt(deals.getByText('$0', { exact: true }));
    await expect(tooltip(page)).toHaveText('0 messages checked');
    // The rules no model checks leave the column empty.
    await expect(news.getByText(/\$/)).toHaveCount(0);
  });

  test.describe(() => {
    test.use({ variant: 'chatgpt' });

    test('through a ChatGPT plan, what the model cost is marked as API prices', async ({ page }) => {
      await throughChatGPT(page);
      await page.goto('/rules');
      const dialog = await writeRule(page);
      await dialog.getByRole('combobox', { name: 'Value 1' }).fill('deals@promo.example.com');
      await dialog.getByRole('combobox', { name: 'Label it as' }).click();
      await page.getByRole('option', { name: 'Marketing' }).click();
      await dialog.getByRole('textbox', { name: 'Only when it is, in your words' }).fill('a sale that ends today');
      await addRule(dialog);
      const opened = rulePanel(page, 'deals@promo.example.com');
      await expect(fact(opened, 'Cost, 30 days')).toHaveText('≈$0');
      await expect(opened.getByText('0 messages checked, at API prices', { exact: true })).toBeVisible();
      await opened.getByRole('button', { name: 'Close' }).click();

      const deals = ruleRows(page).filter({ hasText: 'deals@promo.example.com' });
      await expect(deals.getByText('≈$0', { exact: true })).toBeVisible();
      await pointAt(page.getByRole('main').getByRole('columnheader', { name: 'Cost 30D', exact: true }));
      await expect(tooltip(page)).toHaveText(/At API prices, which your ChatGPT plan covers\.$/);

      await page.goto('/activity');
      await expect(page.getByRole('listitem', { name: /model cost at api prices$/ }).first()).toBeAttached();
    });
  });

  test('Fill in the rule drafts the form from the words, and says what it left out', async ({ page }) => {
    await page.goto('/rules');
    await page.getByRole('button', { name: 'Add a rule' }).click();
    const dialog = ruleDialog(page);
    const words = dialog.getByRole('textbox', { name: 'What should it do?' });
    await words.fill('Archive the deals from promo');
    await dialog.getByRole('button', { name: 'Fill in the rule' }).click();

    await expect(dialog.getByRole('combobox', { name: 'Value 1' })).toHaveValue('deals@promo.example.com');
    await expect(dialog.getByRole('combobox', { name: 'Condition 1' })).toContainText('from');
    await expect(dialog.getByText('Not in this rule')).toBeVisible();
    await expect(dialog.getByText('Add another rule for grace@example.net.')).toBeVisible();
    await expect(dialog.getByRole('combobox', { name: 'Label it as' })).toContainText('No label, just act');
    await expect(dialog.getByRole('combobox', { name: 'What happens to it' })).toContainText('Archive');
    await expect(dialog.getByRole('checkbox', { name: 'Mark it read' })).toBeChecked();

    await dialog.getByRole('button', { name: 'Describe it instead' }).click();
    await expect(words).toHaveValue('Archive the deals from promo');
    await dialog.getByRole('button', { name: 'Fill in the rule' }).click();
    await addRule(dialog);

    await expect(fact(rulePanel(page, 'deals@promo.example.com'), 'Then')).toHaveText('Archive, marked read');
  });

  test('several values read back as one rule, and the list says its name', async ({ page }) => {
    await page.goto('/rules');
    const dialog = await writeRule(page);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('example.com');
    await expect(dialog.getByText('Mail from anyone at example.com.')).toBeVisible();
    await addCondition(dialog, 'from');
    // Typed without a press: the line added takes the cursor.
    await expect(dialog.getByRole('combobox', { name: 'Value 2' })).toBeFocused();
    // Whom they have mail from is suggested, sent in bulk too. Escape closes only the list.
    await page.keyboard.type('sto');
    const store = page.getByRole('option', { name: /sale@store\.example\.com/ });
    await expect(store).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(store).toHaveCount(0);
    await page.keyboard.type('r');
    await expect(store).toBeVisible();
    await page.keyboard.press('ArrowDown');
    await page.keyboard.press('Enter');
    await expect(dialog.getByRole('combobox', { name: 'Value 2' })).toHaveValue('sale@store.example.com');
    await expect(store).toHaveCount(0);
    await addCondition(dialog, 'subject contains');
    await dialog.getByRole('textbox', { name: 'Value 3' }).fill('receipt');
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Shop receipts');
    await expect(dialog.getByText('Mail from sale@store.example.com or from anyone at example.com, with a subject containing “receipt”.')).toBeVisible();
    await addRule(dialog);

    const opened = rulePanel(page, 'Shop receipts');
    await expect(fact(opened, 'Mail')).toHaveText(/sale@store\.example\.com.*example\.com.*receipt/);
    await opened.getByRole('button', { name: 'Close' }).click();
    await expect(row(page, 'Shop receipts')).toContainText('Archive');
  });

  test('a domain’s subdomains are ticked into its rule, and its panel lists those left out', async ({ page }) => {
    await page.goto('/rules');
    const dialog = await writeRule(page);
    const domain = dialog.getByRole('combobox', { name: 'Value 1' });
    await domain.fill('*.example.com');
    await expect(dialog.getByText(/^Give the domain without the \*\./)).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Add rule', exact: true })).toBeDisabled();
    await domain.fill('example.com');
    const store = dialog.getByRole('checkbox', { name: /^store\.example\.com/ });
    await expect(store).not.toBeChecked();
    await store.check();
    await expect(dialog.getByText('Mail from anyone at example.com or store.example.com.')).toBeVisible();
    await addRule(dialog);

    const opened = rulePanel(page, 'anyone at example.com or store.example.com');
    const leftOut = opened.locator('section').filter({ has: page.getByRole('heading', { name: 'Subdomains not in this rule' }) });
    await expect(leftOut.getByRole('link', { name: 'code.example.com' })).toBeVisible();
    await expect(leftOut.getByRole('link', { name: 'store.example.com' })).toHaveCount(0);

    await opened.getByRole('button', { name: 'Change…' }).click();
    const changing = page.getByRole('dialog', { name: 'Change this rule' });
    await expect(changing.getByRole('checkbox', { name: /^store\.example\.com/ })).toBeChecked();
    // Taking the domain away keeps what was ticked under it, on a line of its own.
    await changing.getByRole('button', { name: 'Remove condition 1' }).click();
    await expect(changing.getByRole('combobox', { name: 'Value 1' })).toHaveValue('store.example.com');
    await expect(changing.getByText('Mail from anyone at store.example.com.')).toBeVisible();
  });

  test('a rule for mail sent to one address, in one mailbox, says both, and opens on them to be changed', async ({ page }) => {
    await page.goto('/rules');
    const dialog = await writeRule(page);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('example.com');
    await addCondition(dialog, 'sent to');
    // Their own addresses are suggested first, then whom they write to.
    await dialog.getByRole('combobox', { name: 'Value 2' }).fill('example.org');
    await expect(page.getByRole('option').first()).toHaveText(ME);
    await expect(page.getByRole('option', { name: /Ada Lovelace/ })).toBeVisible();
    await dialog.getByRole('combobox', { name: 'Value 2' }).fill('billing@example.org');
    await dialog.getByRole('combobox', { name: 'Mailbox' }).click();
    await page.getByRole('option', { name: WORK, exact: true }).click();
    await addRule(dialog);

    const opened = rulePanel(page, `anyone at example.com, sent to billing@example.org, in ${WORK}`);
    await opened.getByRole('button', { name: 'Change…' }).click();
    const changing = page.getByRole('dialog', { name: 'Change this rule' });
    await expect(changing.getByRole('combobox', { name: 'Mailbox' })).toContainText(WORK);
    await changing.getByRole('combobox', { name: 'Mailbox' }).click();
    await page.getByRole('option', { name: 'All mailboxes' }).click();
    await changing.getByRole('button', { name: 'Save' }).click();
    await expect(rulePanel(page, 'anyone at example.com, sent to billing@example.org')).toBeVisible();
  });

  test('a rule with the conditions of one already there replaces it', async ({ page }) => {
    await page.goto('/rules');
    await expect(row(page, 'anyone at promo.example.com')).toContainText('Spam');
    const dialog = await writeRule(page);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('promo.example.com');
    await expect(dialog.getByText('Mail from anyone at promo.example.com.')).toBeVisible();
    await expect(dialog.getByRole('group', { name: 'Replaces' })).toHaveText(/Spam$/);
    // Pressed with the suggestions still open, as someone who typed the whole domain does.
    await expect(page.getByRole('option', { name: 'deals@promo.example.com' })).toBeVisible();
    await addRule(dialog);

    await rulePanel(page, 'anyone at promo.example.com').getByRole('button', { name: 'Close' }).click();
    await expect(ruleRows(page)).toHaveCount(4);
    await expect(row(page, 'anyone at promo.example.com')).toContainText('Archive');
  });

  test('closing the dialog adds nothing and leaves the address as it was', async ({ page }) => {
    await page.goto('/rules');
    const dialog = ruleDialog(page);
    await page.getByRole('button', { name: 'Add a rule' }).click();
    await dialog.getByRole('textbox', { name: 'What should it do?' }).fill('Archive the deals from promo');
    await dialog.getByRole('button', { name: 'Close' }).click();
    await expect(dialog).toHaveCount(0);

    await page.getByRole('button', { name: 'Add a rule' }).click();
    // Each opening starts on the question, empty.
    await expect(dialog.getByRole('textbox', { name: 'What should it do?' })).toHaveValue('');
    await dialog.getByRole('button', { name: 'Write it yourself' }).click();
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('deals@promo.example.com');
    await page.keyboard.press('Escape');
    await expect(dialog).toHaveCount(0);

    await expect(ruleRows(page)).toHaveCount(4);
    await query(page).toBe('');
  });

  test('a select opened from the keyboard shows focus by its fill, with no outline around its list', async ({ page }) => {
    await page.goto('/rules');
    const dialog = await writeRule(page);
    const label = dialog.getByRole('combobox', { name: 'Label it as' });
    // Reached by Tab, so the browser shows the focus.
    await label.focus();
    await page.keyboard.press('Shift+Tab');
    await page.keyboard.press('Tab');
    await expect(label).toBeFocused();
    await expect(label).toHaveCSS('outline-style', 'solid');
    await page.keyboard.press('ArrowDown');
    const list = page.getByRole('listbox');
    await expect(list).toBeVisible();
    await expect(list).toHaveCSS('outline-style', 'none');
    await page.keyboard.press('ArrowDown');
    for (const option of await list.getByRole('option').all()) await expect(option).toHaveCSS('outline-style', 'none');
  });

  test('a rule whose label leaves mail in the inbox offers nothing to apply there, and opens on its panel alone', async ({ page }) => {
    await page.goto('/rules');
    const dialog = await writeRule(page);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('friend@example.org');
    await dialog.getByRole('combobox', { name: 'Label it as' }).click();
    await page.getByRole('option', { name: 'Personal' }).click();
    await expect(dialog.getByRole('checkbox', { name: 'Apply to mail already there' })).toHaveCount(0);
    await dialog.getByRole('button', { name: 'Add rule', exact: true }).click();

    const opened = rulePanel(page, 'friend@example.org');
    await expect(opened).toBeVisible();
    await expect(page.getByRole('dialog', { name: 'Apply to your inbox' })).toHaveCount(0);
    await path(page).toBe(`/rules/${await ruleId(page)}`);
    await query(page).toBe('');
  });

  test("a rule's panel steps through the list, is its own address, and closes to the list", async ({ page }) => {
    const news = await openRule(page, 'anyone at news.example.com');
    await expect(news.getByText('1 of 4')).toBeVisible();
    await expect(news.getByRole('button', { name: 'Previous' })).toBeDisabled();
    await expect(fact(news, 'Then')).toHaveText('Archive as Newsletters');
    await expect(fact(news, 'Matched, 30 days')).toHaveText('2');
    // Today's column: decided while Mild was off, so not changed in Gmail. No model read them, so no cost.
    await expect(news.getByRole('listitem', { name: /: 0 changed in gmail, 2 left alone$/ })).toHaveCount(1);
    await expect(news.getByText('Model cost, 30 days')).toHaveCount(0);
    await expect(news.getByRole('cell', { name: 'This week in widgets' })).toBeVisible();
    const first = await ruleId(page);

    await news.getByRole('button', { name: 'Next' }).click();
    await expect(rulePanel(page, 'orders@shop.example.com').getByText('2 of 4')).toBeVisible();
    await path(page).not.toBe(`/rules/${first}`);

    await page.goto(`/rules/${first}`);
    await expect(news).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(news).toHaveCount(0);
    await path(page).toBe('/rules');
    await query(page).toBe('');
    await expect(ruleRows(page)).toHaveCount(4);
  });

  test("Back closes a rule's panel opened from the list, as on a phone, where it covers the screen", async ({ page }) => {
    const news = await openRule(page, 'anyone at news.example.com');
    await expect(news).toBeVisible();
    await page.setViewportSize(PHONE);
    await page.goBack();
    await expect(news).toHaveCount(0);
    await path(page).toBe('/rules');

    // Stepped through, it is still one entry.
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.getByRole('cell', { name: 'anyone at news.example.com' }).click();
    await news.getByRole('button', { name: 'Next' }).click();
    const orders = rulePanel(page, 'orders@shop.example.com');
    await expect(orders).toBeVisible();
    await page.goBack();
    await expect(orders).toHaveCount(0);
    await path(page).toBe('/rules');

    // Closed by its own press, it leaves no entry for Back to open it again.
    await page.getByRole('cell', { name: 'anyone at news.example.com' }).click();
    await news.getByRole('button', { name: 'Close' }).click();
    await expect(news).toHaveCount(0);
    await path(page).toBe('/rules');
    await page.goBack();
    await path(page).not.toMatch(/^\/rules/);
  });

  test("a message the rule decided opens over the rule's panel, and closing it returns there", async ({ page }) => {
    await page.goto('/rules');
    const dialog = await writeRule(page);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('sale@store.example.com');
    await addRule(dialog);
    const opened = rulePanel(page, 'sale@store.example.com');
    const rule = await ruleId(page);

    await opened.getByRole('cell', { name: 'Winter sale starts now' }).click();
    const message = reader(page);
    await expect(readerHeading(page, 'Winter sale starts now')).toBeVisible();
    await param(page, 'message').toBe('m8');

    await back(page).click();
    await expect(message).toHaveCount(0);
    await expect(opened).toBeVisible();
    await path(page).toBe(`/rules/${rule}`);
    await query(page).toBe('');
  });

  test.describe('while Gmail is still listing the inbox', () => {
    test.use({ listing: true });

    test('Apply to your inbox says about how many and shows the newest, then applies in the background until stopped', async ({ page }) => {
      await page.goto('/rules');
      const dialog = await writeRule(page);
      await dialog.getByRole('combobox', { name: 'Value 1' }).fill('sale@store.example.com');
      await expect(dialog.getByRole('checkbox', { name: 'Apply to mail already there' })).toBeChecked();
      await dialog.getByRole('button', { name: 'Add rule', exact: true }).click();

      const apply = page.getByRole('dialog', { name: 'Apply to your inbox' });
      await expect(apply.getByText('About 1,200')).toBeVisible();
      await expect(apply.getByRole('rowgroup').last().getByRole('row')).toHaveCount(6);
      await expect(apply.getByRole('cell', { name: 'Found in Gmail 1' })).toBeVisible();
      await apply.getByRole('button', { name: 'Archive all' }).click();
      await expect(apply).toHaveCount(0);

      const opened = rulePanel(page, 'sale@store.example.com');
      // Gmail answered the first page of 500, and is still listing the rest.
      await expect(async () => {
        await page.reload();
        await expect(opened.getByText('Finding them in Gmail · 500 so far')).toBeVisible({ timeout: 1000 });
      }).toPass();
      await opened.getByRole('button', { name: 'Stop' }).click();
      await expect(opened.getByText('Finding them in Gmail', { exact: false })).toHaveCount(0);
      await expect(opened.getByRole('button', { name: 'Apply to inbox…' })).toBeVisible();
    });
  });

  test('removing a rule from its panel asks what goes, and Cancel keeps it', async ({ page }) => {
    const opened = await openRule(page, 'anyone at promo.example.com');
    const ask = removeQuestion(page);

    await opened.getByRole('button', { name: 'Remove…' }).click();
    await expect(ask).toContainText('anyone at promo.example.com');
    await expect(ask.getByRole('button', { name: 'Remove', exact: true })).toBeFocused();
    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toHaveCount(0);
    await expect(opened).toBeVisible();

    await removeRule(opened);
    await expect(toast(page, 'Mail from anyone at promo.example.com')).toBeVisible();
    await expect(opened).toHaveCount(0);
    await query(page).toBe('');
    await expect(ruleRows(page)).toHaveCount(3);
    await expect(row(page, 'anyone at promo.example.com')).toHaveCount(0);
  });

  test('removing a rule from its row asks the same, and opens no panel', async ({ page }) => {
    await page.goto('/rules');
    const promo = row(page, 'anyone at promo.example.com');
    await promo.getByRole('button', { name: 'Remove this rule' }).click();
    const ask = removeQuestion(page);
    await expect(ask).toContainText('anyone at promo.example.com');
    await expect(rulePanel(page, 'anyone at promo.example.com')).toHaveCount(0);

    await ask.getByRole('button', { name: 'Cancel' }).click();
    await expect(ask).toHaveCount(0);
    await promo.getByRole('button', { name: 'Remove this rule' }).click();
    await expect(ask).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(ask).toHaveCount(0);

    await removeRule(promo);
    await expect(promo).toHaveCount(0);
    await expect(ruleRows(page)).toHaveCount(3);
    await expect(rulePanel(page, 'anyone at promo.example.com')).toHaveCount(0);
    await query(page).toBe('');
  });

  test('Escape on Remove this rule? in a panel takes back the question and leaves the panel open', async ({ page }) => {
    const opened = await openRule(page, 'anyone at promo.example.com');
    await opened.getByRole('button', { name: 'Remove…' }).click();
    await expect(removeQuestion(page)).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(removeQuestion(page)).toHaveCount(0);
    await expect(opened).toBeVisible();
    await opened.getByRole('button', { name: 'Previous' }).click({ timeout: 2000 });
    await expect(rulePanel(page, 'anyone at ci.example.org')).toBeVisible();
  });

  test('a rule is changed from its panel in place, never into a twin of another, and Undo puts it back', async ({ page }) => {
    const opened = await openRule(page, 'anyone at promo.example.com');
    const id = await ruleId(page);
    await expect(fact(opened, 'Then')).toHaveText('Spam');
    await opened.getByRole('button', { name: 'Change…' }).click();
    const dialog = page.getByRole('dialog', { name: 'Change this rule' });
    await expect(dialog.getByRole('combobox', { name: 'Value 1' })).toHaveValue('promo.example.com');
    await expect(dialog.getByRole('combobox', { name: 'What happens to it' })).toContainText('Spam');

    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('news.example.com');
    await expect(dialog.getByText('Another rule has exactly these conditions. Change that one, or remove it first.')).toBeVisible();
    const save = dialog.getByRole('button', { name: 'Save', exact: true });
    await expect(save).toBeDisabled();

    // Left before its suggestions come, the box gives them up rather than open them over the select pressed next.
    const forDeals = (request: Request) => request.url().includes('/api/mail/addresses') && request.url().includes('deals');
    const held = Promise.withResolvers<void>();
    await page.route('**/api/mail/addresses**', () => held.promise);
    const asked = page.waitForRequest(forDeals);
    const dropped = page.waitForEvent('requestfailed', forDeals);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('deals.example.com');
    await asked;
    await dialog.getByRole('combobox', { name: 'What happens to it' }).click();
    await dropped;
    held.resolve();
    await page.getByRole('option', { name: 'Archive', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Name' }).fill('Deals');
    await save.click();
    await expect(toast(page, 'Deals: archive it')).toContainText('Rule changed');
    const changed = rulePanel(page, 'Deals');
    await expect(fact(changed, 'Mail')).toHaveText('anyone at deals.example.com');
    await expect(fact(changed, 'Then')).toHaveText('Archive');
    await path(page).toBe(`/rules/${id}`);

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(toast(page, 'Rule put back')).toBeVisible();
    await expect(fact(rulePanel(page, 'anyone at promo.example.com'), 'Then')).toHaveText('Spam');
  });

  test('Undo takes the rule back, and its panel goes from the page and the address', async ({ page }) => {
    await page.goto('/rules');
    const dialog = await writeRule(page);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('someone@example.com');
    await addRule(dialog);
    await expect(rulePanel(page, 'someone@example.com')).toBeVisible();

    await page.getByRole('button', { name: 'Undo' }).click();
    await expect(toast(page, 'Rule taken back')).toBeVisible();
    await expect(rulePanel(page, 'someone@example.com')).toHaveCount(0);
    await expect(ruleRows(page)).toHaveCount(4);
    await query(page).toBe('');
  });
});

test.describe('Apply to your inbox, with what is due begun', () => {
  test('the press begins the rule’s run as a Workflow run, which finishes once it has gone through what the search found, and the next pass moves it', async ({
    page,
    sift,
  }) => {
    await page.goto('/rules');
    const dialog = await writeRule(page);
    await dialog.getByRole('combobox', { name: 'Value 1' }).fill('sale@store.example.com');
    await dialog.getByRole('button', { name: 'Add rule', exact: true }).click();
    const apply = page.getByRole('dialog', { name: 'Apply to your inbox' });
    await expect(apply.getByRole('cell', { name: 'Winter sale starts now' })).toBeVisible();
    await apply.getByRole('button', { name: 'Archive 1' }).click();
    await expect(apply).toHaveCount(0);

    const opened = rulePanel(page, 'sale@store.example.com');
    await expect(async () => {
      await page.reload();
      // Decided, to be carried out at the next pass, so no longer listed as waiting.
      await expect(opened.getByRole('button', { name: 'Apply to inbox…' })).toBeVisible({ timeout: 1000 });
      await expect(opened.getByRole('cell', { name: 'Winter sale starts now' })).toHaveCount(0, { timeout: 1000 });
    }).toPass();
    await expect(opened.getByText('Finding them in Gmail', { exact: false })).toHaveCount(0);

    await page.goto('/?settings=1');
    await settingsActive(page).getByRole('button', { name: 'Check now' }).click();
    await expect.poll(() => sift.google().mailbox(ME).labelsOf('m8')).not.toContain('INBOX');
  });
});
