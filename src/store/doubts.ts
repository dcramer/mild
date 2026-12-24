import { and, asc, count, decisions, eq, examples, feedback, inArray, labels, lt, messages, notInArray, rules, sql } from './query.ts';
import type { Sql } from './sql.ts';
import { exampleKeys, openEnvelope } from './content.ts';
import { ofMessage } from './decisions.ts';
import type { DigestItem, Highlight } from './digests.ts';
import { plain } from '../plain.ts';

/** More of a sender's mail than this in one digest is not raised for what the person said of their last: it would bury the rest. The model looks through it. */
const FEW = 3;

/**
 * A sender's first mail under a label says something only once the label's senders come back: it has had this much
 * mail, and at most this share of it from senders seen once. Where nearly every sender is new (cold sales, or any
 * label's first digest) it would raise everything.
 */
const KNOWN_AFTER = 20;
const MOSTLY_ONCE = 0.5;

/** Mail the record cannot say belongs or not, for the model: why Mild placed it, and what the person did with the sender's last. */
interface Unsure {
  item: DigestItem;
  placed: string;
  owner?: string;
  /** What the record says of it, for when the model cannot: on the newest of a sender's too many to raise. */
  otherwise?: Highlight;
}

export interface Placing {
  /** What may not belong, from the record alone. */
  doubts: Highlight[];
  unsure: Unsure[];
  /** Decisions of the person's own rule, or on mail like one of the sender's they agreed about, with nothing said against. */
  sure: Set<number>;
}

type Answer = 'agreed' | 'kept' | 'moved' | 'spam';
// What was done with it comes first: moved back to the inbox or marked spam in Gmail, mail keeps its label.
const answerOf = (disposition: string, same: boolean): Answer =>
  disposition === 'keep' ? 'kept' : !same ? 'moved' : disposition === 'spam' ? 'spam' : 'agreed';

/**
 * How well each message of a label's digest, which ends at `until`, is known to belong there. A rule of the person's says
 * so; a rule of Mild's own, one met by the model's reading (a condition in words, or a label it waits for), and one
 * removed since do not.
 */
export async function placing(db: Sql, labelId: string, items: readonly DigestItem[], until: number): Promise<Placing> {
  const sure = new Set<number>();
  if (items.length === 0) return { doubts: [], unsure: [], sure };
  const placed = new Map(
    (
      await db
        .select({
          id: decisions.id,
          sender: messages.senderHash,
          byRule: sql<boolean>`${decisions.stage} = 'rules' AND coalesce(${rules.source}, 'learned') <> 'learned'`,
        })
        .from(decisions)
        .innerJoin(messages, ofMessage)
        .leftJoin(rules, eq(rules.id, decisions.ruleId))
        .where(
          inArray(
            decisions.id,
            items.map((i) => i.decisionId),
          ),
        )
    ).map((r) => [r.id, r] as const),
  );
  const guessed = items
    .filter((i) => {
      if (!placed.get(i.decisionId)!.byRule) return true;
      sure.add(i.decisionId);
      return false;
    })
    .map((item) => ({ item, sender: placed.get(item.decisionId)!.sender }))
    .toSorted((a, b) => a.item.decisionId - b.item.decisionId);
  if (guessed.length === 0) return { doubts: [], unsure: [], sure };

  const senders = [...new Set(guessed.map((g) => g.sender))];
  const said = await answersAbout(db, labelId, senders);
  const before = await placedBefore(
    db,
    labelId,
    items.map((i) => i.decisionId),
    until,
  );
  const perSender = Map.groupBy(guessed, (g) => g.sender);

  const doubts: Highlight[] = [];
  const asked: Omit<Unsure, 'placed'>[] = [];
  const met = new Set<string>();
  for (const { item, sender } of guessed) {
    const answers = said.get(sender) ?? [];
    const last = answers.at(-1);
    const first = !met.has(sender) && !before.senders.has(sender);
    met.add(sender);
    if (answers.some((a) => a.decisionId === item.decisionId && a.answer === 'agreed')) sure.add(item.decisionId);
    else if (last?.answer === 'kept' || last?.answer === 'moved') {
      const raised: Highlight = {
        decision: item.decisionId,
        why: '',
        because: last.answer,
        ...(last.answer === 'moved' && last.labelId ? { labelId: last.labelId } : {}),
      };
      const theirs = perSender.get(sender)!;
      if (theirs.length <= FEW) doubts.push(raised);
      else
        asked.push({
          item,
          owner: last.answer === 'kept' ? 'kept their last one in the inbox' : `said their last one was ${last.label ?? 'something else'}`,
          ...(theirs.reduce((a, b) => (b.item.receivedAt > a.item.receivedAt ? b : a)).item === item ? { otherwise: raised } : {}),
        });
    } else if (!last && first && before.known) doubts.push({ decision: item.decisionId, why: '', because: 'first' });
    else {
      const { subjectHash } = exampleKeys(db, {
        from: { address: item.from.address, domain: item.from.address.split('@')[1] ?? '' },
        subject: item.subject,
      });
      const like = subjectHash !== null && answers.some((a) => a.subjectHash === subjectHash);
      if (like && answers.every((a) => a.answer === 'agreed')) sure.add(item.decisionId);
      else asked.push({ item });
    }
  }
  const reasons = await reasonsOf(
    db,
    asked.map((a) => a.item.decisionId),
  );
  return { doubts, unsure: asked.map((a) => ({ ...a, placed: reasons.get(a.item.decisionId)! })), sure };
}

/** The person's last answer about each of these senders' messages, as it bears on the label, oldest answer first. */
async function answersAbout(db: Sql, labelId: string, senders: readonly string[]) {
  const rows = await db
    .select({
      sender: messages.senderHash,
      accountId: messages.accountId,
      messageId: messages.id,
      decisionId: feedback.decisionId,
      labelId: feedback.labelId,
      label: labels.name,
      disposition: feedback.disposition,
      subjectHash: examples.subjectHash,
    })
    .from(feedback)
    .innerJoin(decisions, eq(decisions.id, feedback.decisionId))
    .innerJoin(messages, ofMessage)
    .leftJoin(labels, eq(labels.id, feedback.labelId))
    .leftJoin(examples, and(eq(examples.accountId, messages.accountId), eq(examples.messageId, messages.id)))
    .where(inArray(messages.senderHash, [...senders]))
    .orderBy(asc(feedback.createdAt), asc(feedback.id));
  const last = new Map(rows.map((r) => [`${r.accountId}/${r.messageId}`, r]));
  return Map.groupBy(
    rows.filter((r) => last.get(`${r.accountId}/${r.messageId}`) === r).map((r) => ({ ...r, answer: answerOf(r.disposition, r.labelId === labelId) })),
    (r) => r.sender,
  );
}

/** The senders whose mail went in the label's digests before this one, `own`, and whether the label is one whose senders come back. */
async function placedBefore(db: Sql, labelId: string, own: readonly number[], until: number): Promise<{ senders: Set<string>; known: boolean }> {
  const rows = await db
    .select({ sender: messages.senderHash, mail: count() })
    .from(decisions)
    .innerJoin(messages, ofMessage)
    .where(
      and(
        eq(decisions.labelId, labelId),
        eq(decisions.digest, true),
        eq(decisions.outcome, 'done'),
        eq(decisions.byUser, false),
        lt(decisions.decidedAt, until),
        notInArray(decisions.id, [...own]),
      ),
    )
    .groupBy(messages.senderHash);
  const mail = rows.reduce((n, r) => n + r.mail, 0);
  const once = rows.filter((r) => r.mail === 1).length;
  return { senders: new Set(rows.map((r) => r.sender)), known: mail >= KNOWN_AFTER && once / mail <= MOSTLY_ONCE };
}

async function reasonsOf(db: Sql, ids: readonly number[]): Promise<Map<number, string>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ id: decisions.id, accountId: decisions.accountId, messageId: decisions.messageId, reason: decisions.reason })
    .from(decisions)
    .where(inArray(decisions.id, [...ids]));
  return new Map(rows.map((r) => [r.id, plain(openEnvelope(db, r.accountId, r.messageId, { reason: r.reason }).reason)]));
}
