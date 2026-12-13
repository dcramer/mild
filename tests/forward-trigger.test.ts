import { fauxAssistantMessage, fauxProvider, fauxToolCall, type Models } from '@earendil-works/pi-ai';
import { expect, it, vi } from 'vitest';
import { createJudge } from '../src/model/judge.ts';
import { recordSync } from '../src/store/messages.ts';
import { addRule } from '../src/store/rules.ts';
import { VERDICT_TOOL } from '../src/triage/prompt.ts';
import { triageAccount } from '../src/work/triage.ts';
import { connectGmail, fakeGoogle, firstAccount, openUserDb } from './fixtures.ts';
import { ACCOUNT, facts } from './helpers.ts';

const fake = fakeGoogle();
const SHOP = 'billing@shop.example.com';

it('a rule that waits for a label has new mail forwarded once a model gives it that label', async () => {
  const db = await openUserDb(ACCOUNT);
  const gmail = connectGmail(fake.google);
  const ruleId = await addRule(db, { match: { from: [SHOP] }, whenLabel: 'transactional', disposition: 'archive', forward: 'bills@example.org' }, 'user');
  gmail.gmail.deliver({ id: 'r1', from: SHOP, subject: 'Your receipt', text: 'Total $12', labelIds: ['INBOX'] });
  await recordSync(
    db,
    ACCOUNT,
    [facts({ messageId: 'r1', from: { address: SHOP, domain: 'shop.example.com', name: 'Shop' }, subject: 'Your receipt' })],
    '2',
    0,
  );
  const model = fauxProvider().getModel();
  const verdict = fauxAssistantMessage([fauxToolCall(VERDICT_TOOL, { reason: 'A receipt.', label: 'transactional', confidence: 0.95 })], {
    stopReason: 'toolUse',
  });
  const models = { completeSimple: async () => verdict } as unknown as Models;
  const forward = vi.fn(async () => null);

  await triageAccount(
    { db, mailbox: gmail.mailbox, model: { judge: createJudge(models, model, 'low'), model: 'faux/model' }, sources: gmail, forward },
    await firstAccount(db),
  );
  expect(forward).toHaveBeenCalledWith(expect.objectContaining({ messageId: 'r1' }), ruleId, expect.any(Number));
});
