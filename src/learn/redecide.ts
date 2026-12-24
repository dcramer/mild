import { alias, and, decisions, desc, eq, exists, feedback, lt, max, ne, notExists, isNotNull, isNull, rules as ruleRows, sql } from '../store/query.ts';
import type { Sql } from '../store/sql.ts';
import { openEnvelope } from '../store/content.ts';
import { isCurrent, recordDecision } from '../store/decisions.ts';
import { listLabels } from '../store/labels.ts';
import { lastStandingChange } from '../store/actions.ts';
import { getFacts } from '../store/messages.ts';
import { countRuleHit, listRules } from '../store/rules.ts';
import { cachedCorrespondent } from '../store/senders.ts';
import { describeRule, rulesStage, settle } from '../triage/stages/rules.ts';
import type { Rule } from '../triage/rule.ts';
import { type Decision, type Disposition, LEAVE_IN_INBOX, type Label, type StageName, SURE, labelled } from '../triage/types.ts';
import { type Suggestion, pendingSuggestions } from '../store/suggestions.ts';
import { plain } from '../plain.ts';

const STANDING = {
  id: decisions.id,
  stage: decisions.stage,
  disposition: decisions.disposition,
  subscription: decisions.subscription,
  labelId: decisions.labelId,
  block: decisions.block,
  digest: decisions.digest,
  markRead: decisions.markRead,
  confidence: decisions.confidence,
  reason: decisions.reason,
  runId: decisions.runId,
  ruleId: decisions.ruleId,
};

const p = alias(decisions, 'p');
const answeredDecision = alias(decisions, 'answered');
const WILL: Record<Disposition, string> = { keep: 'kept', archive: 'archived', spam: 'marked as spam', review: 'left for you' };
const hides = (disposition: Disposition) => disposition === 'archive' || disposition === 'spam';

const same = (
  standing: { disposition: Disposition; labelId: string | null; subscription: string; block: boolean; digest: boolean; markRead: boolean },
  next: Decision,
) =>
  standing.disposition === next.disposition &&
  standing.labelId === (next.labelId ?? null) &&
  standing.subscription === next.subscription &&
  standing.block === (next.block ?? false) &&
  standing.digest === (next.digest ?? false) &&
  standing.markRead === (next.markRead ?? false);

interface Standing {
  stage: StageName;
  disposition: Disposition;
  subscription: Decision['subscription'];
  labelId: string | null;
  block: boolean;
  digest: boolean;
  markRead: boolean;
  confidence: number | null;
  reason: string;
  runId: number | null;
  ruleId: string | null;
}

/**
 * What the model said of mail its first decision was already a rule's on: the label stands where the rule only said what
 * happens to it, and the rule is there to say so. Undefined where the rule named the label, or has gone.
 */
function underRule(current: Standing, rules: readonly Rule[], labels: readonly Label[]): Standing | undefined {
  const rule = rules.find((r) => r.id === current.ruleId);
  const label = labels.find((l) => l.id === current.labelId);
  if (current.stage !== 'model' || !rule || rule.labelId !== undefined || !label) return undefined;
  const said = `rule: ${describeRule({ rule, label })}. `;
  return { ...current, ruleId: null, reason: current.reason.startsWith(said) ? current.reason.slice(said.length) : current.reason };
}

/**
 * Bring an account's waiting suggestions, and the mail its user's rules decided while Mild was off and that is still
 * where it was, into line with its rules and labels as they are now, without a model. Call it after a rule or a label
 * changes. For each one:
 *
 * - a rule now decides it: that decision is recorded (a rule of the user's settles it, so it stops
 *   being a suggestion; a rule Mild learned only counts if the outcome differs);
 * - no rule does by itself, and its label now has a different outcome, or a rule waiting for that label now
 *   says what happens: the same label is recorded with the new outcome. The label is still the tier's
 *   word; only what follows from it is worked out again;
 * - the rule that decided it has gone: it goes back to what a tier said before the rule, or to review.
 *
 * Mail Mild left for review while on is settled only by a rule of the user's that decides it by itself, or that
 * waits for the label the model was sure of: that is recorded as the user's press, to be carried out, and the label Mild put on it, if it guessed one,
 * is returned in `marks` to take back. Nothing else changes it.
 *
 * Mail a rule decided only because of an earlier call here is included, so removing that rule brings
 * the suggestion back. So is all a rule Mild made decided (`learnedGone`, just removed). Mail the user answered for
 * is never touched, including while this runs: it is one transaction, and each message is checked again just
 * before its decision is recorded.
 */
export async function redecideWaiting(db: Sql, accountId: string, now: number = Date.now(), learnedGone?: string): Promise<Redecided> {
  return await db.transaction(async (tx) => await redecide(tx, accountId, now, learnedGone));
}

interface Redecided {
  /** How many decisions were recorded. */
  recorded: number;
  /** The changes that labelled mail left for review that a rule of the user's has now settled, to undo in Gmail. */
  marks: number[];
}

/**
 * Whether `decisionId` still stands for its message and is unanswered. Its row is locked first, so an
 * answer to it (whose feedback row refers to it) waits until this transaction is done, or is seen here.
 */
async function stillWaiting(db: Sql, accountId: string, messageId: string, decisionId: number): Promise<boolean> {
  await db.select({ id: decisions.id }).from(decisions).where(eq(decisions.id, decisionId)).for('update');
  const [latest] = await db
    .select({ id: max(decisions.id) })
    .from(decisions)
    .where(and(eq(decisions.accountId, accountId), eq(decisions.messageId, messageId)));
  if (latest?.id !== decisionId) return false;
  const answered = await db.select({ id: feedback.id }).from(feedback).where(eq(feedback.decisionId, decisionId)).limit(1);
  return answered.length === 0;
}

async function redecide(db: Sql, accountId: string, now: number, learnedGone: string | undefined): Promise<Redecided> {
  const labels = await listLabels(db);
  const stored = await listRules(db);
  let known: boolean | undefined;
  const options = { hasWritten: () => known };
  const rules = rulesStage(stored, labels, options);
  // For mail another tier has spoken of: a rule that waits for what it said is not passed over for a broader one.
  const besideTier = rulesStage(stored, labels, { ...options, judged: true });
  // Decided by a rule that no longer exists, after another tier had already decided it, and never answered.
  const orphaned: Pick<Suggestion, 'decisionId' | 'messageId'>[] = await db
    .select({ decisionId: decisions.id, messageId: decisions.messageId })
    .from(decisions)
    .where(
      and(
        eq(decisions.accountId, accountId),
        eq(decisions.carryOut, false),
        isNotNull(decisions.ruleId),
        isCurrent(db),
        notExists(
          db
            .select({ one: sql`1` })
            .from(ruleRows)
            .where(eq(ruleRows.id, decisions.ruleId)),
        ),
        notExists(
          db
            .select({ one: sql`1` })
            .from(feedback)
            .innerJoin(answeredDecision, eq(answeredDecision.id, feedback.decisionId))
            .where(and(eq(answeredDecision.accountId, decisions.accountId), eq(answeredDecision.messageId, decisions.messageId))),
        ),
        exists(
          db
            .select({ one: sql`1` })
            .from(p)
            .where(and(eq(p.accountId, decisions.accountId), eq(p.messageId, decisions.messageId), lt(p.id, decisions.id))),
        ),
      ),
    );
  // A rule Mild made decides suggestions, but once it is gone nothing says it was Mild's, and its mail would read
  // as decided by a rule of the user's: so what it decided and nothing carried out is brought back here, at once.
  const released: Pick<Suggestion, 'decisionId' | 'messageId'>[] =
    learnedGone === undefined
      ? []
      : await db
          .select({ decisionId: decisions.id, messageId: decisions.messageId })
          .from(decisions)
          .where(
            and(
              eq(decisions.accountId, accountId),
              eq(decisions.ruleId, learnedGone),
              eq(decisions.carryOut, false),
              eq(decisions.byUser, false),
              isCurrent(db),
            ),
          );
  // Decided by a rule of the user's while Mild was off, not carried out and never answered: not a suggestion, but
  // the rule changed since may now say otherwise of it.
  const ruledBefore: Pick<Suggestion, 'decisionId' | 'messageId'>[] = await db
    .select({ decisionId: decisions.id, messageId: decisions.messageId })
    .from(decisions)
    .innerJoin(ruleRows, eq(ruleRows.id, decisions.ruleId))
    .where(
      and(
        eq(decisions.accountId, accountId),
        eq(decisions.carryOut, false),
        eq(decisions.byUser, false),
        ne(ruleRows.source, 'learned'),
        isCurrent(db),
        notExists(
          db
            .select({ one: sql`1` })
            .from(feedback)
            .where(eq(feedback.decisionId, decisions.id)),
        ),
      ),
    );
  const unchangedUnless = new Set(ruledBefore.map((r) => r.messageId));
  const suggested = await pendingSuggestions(db, { accountId });
  const marked = new Set(suggested.filter((s) => s.carriedOut).map((s) => s.messageId));
  const waiting = new Map([...ruledBefore, ...suggested, ...orphaned, ...released].map((s) => [s.messageId, s.decisionId] as const));

  let recorded = 0;
  const marks: number[] = [];
  for (const [messageId, decisionId] of waiting) {
    const facts = await getFacts(db, accountId, messageId);
    const [standing] = await db.select(STANDING).from(decisions).where(eq(decisions.id, decisionId));
    if (!facts || !standing) continue;
    const current = plain(openEnvelope(db, accountId, messageId, standing));
    known = await cachedCorrespondent(db, accountId, facts.from.address, now);

    let next: Decision | null = null;
    // What a model decided, worked out again, is still that call's.
    let runId: number | null = null;
    // What the tier said before any rule had a hand in it.
    const fromRule = current.stage === 'rules' || current.ruleId !== null;
    const base = fromRule
      ? ((
          await db
            .select(STANDING)
            .from(decisions)
            .where(and(eq(decisions.accountId, accountId), eq(decisions.messageId, messageId), ne(decisions.stage, 'rules'), isNull(decisions.ruleId)))
            .orderBy(desc(decisions.id))
            .limit(1)
        ).map((r) => plain(openEnvelope(db, accountId, messageId, r)))[0] ?? underRule(current, stored, labels))
      : current;
    const label = labels.find((l) => l.id === base?.labelId);
    const before = base?.reason.replace(/^.* Before: /, '') ?? '';
    // With its label's rules applied, as when the model had just said it.
    const settled =
      base && (label || (base.stage === 'model' && base.labelId === null))
        ? settle(
            stored,
            labels,
            facts,
            {
              ...(label ? labelled(label) : { disposition: 'review' as const, subscription: 'preserve' as const }),
              stage: base.stage,
              ...(base.confidence === null ? {} : { confidence: base.confidence }),
              reason: before,
            },
            options,
          )
        : null;
    const ruled = settled ? ((await besideTier.decide(facts)) ?? (settled.ruleId ? settled : null)) : await rules.decide(facts);
    if (base && ruled === settled) runId = base.runId;
    if (marked.has(messageId)) {
      // Left for review while on: only a rule of the user's that needs no more of a model takes it from them.
      if (!ruled || stored.find((r) => r.id === ruled.ruleId)?.learned || !(await stillWaiting(db, accountId, messageId, decisionId))) continue;
      const mark = await lastStandingChange(db, accountId, messageId);
      await recordDecision(db, accountId, messageId, ruled, { carryOut: true, byUser: true, now, ...(runId === null ? {} : { runId }) });
      if (ruled.ruleId) await countRuleHit(db, ruled.ruleId);
      if (mark) marks.push(mark.id);
      recorded++;
      continue;
    }
    if (ruled) {
      const learned = stored.find((r) => r.id === ruled.ruleId)?.learned ?? false;
      if (!learned || !same(current, ruled)) next = ruled;
    } else {
      if (base && label) {
        // No rule speaks for it: what follows is its label's to say. Unknown counts as written to, unless the earlier
        // decision hid the mail: the sender was checked then. A digest may take mail whose sender was not, so it speaks
        // only for another digest.
        const outcome = labelled(label);
        const safe = known === false || (known === undefined && hides(base.disposition) && (!base.digest || outcome.digest === true));
        const unsure = base.stage === 'model' && (base.confidence ?? 0) < SURE;
        // What Leave in inbox does never changes, so what was decided under it stands.
        const held = label.id === LEAVE_IN_INBOX ? base.disposition === 'review' : unsure || (hides(outcome.disposition) && !safe);
        const derived: Decision = {
          ...(held
            ? { disposition: 'review', subscription: 'preserve', labelId: label.id, ...(label.gmailLabel ? { gmailLabel: label.gmailLabel } : {}) }
            : outcome),
          stage: base.stage,
          ...(base.confidence === null ? {} : { confidence: base.confidence }),
          reason: held
            ? `${label.name} is now ${WILL[outcome.disposition]}, but ${unsure ? 'Mild was not sure enough to act on it' : known ? 'you have written to this sender' : 'whether you have written to this sender is not known'}. Before: ${before}`
            : `${label.name} is now ${WILL[outcome.disposition]}. Before: ${before}`,
        };
        const changed = !same(base, derived);
        if (fromRule || changed) next = changed ? derived : { ...derived, reason: base.reason };
        runId = base.runId;
      } else if (base?.labelId) {
        // Labels are never deleted, so one not found here was removed.
        next = { disposition: 'review', subscription: 'preserve', stage: 'fallback', reason: 'the label it was given has been removed' };
      } else if (fromRule) {
        next = { disposition: 'review', subscription: 'preserve', stage: 'fallback', reason: 'the rule that decided this no longer applies' };
      }
    }
    // Mail a rule of the user's already settled is decided again only where what follows has changed.
    if (next && unchangedUnless.has(messageId) && current.ruleId === (next.ruleId ?? null) && same(current, next)) continue;
    if (!next || !(await stillWaiting(db, accountId, messageId, decisionId))) continue;
    await recordDecision(db, accountId, messageId, next, { now, ...(runId === null ? {} : { runId }) });
    if (next.ruleId) await countRuleHit(db, next.ruleId);
    recorded++;
  }
  return { recorded, marks };
}
