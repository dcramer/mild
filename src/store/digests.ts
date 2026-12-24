import { actions, and, asc, decisions, desc, digests, eq, feedback, gt, inArray, isNull, labels, lte, mailBodies, max, messages } from './query.ts';
import { costOf } from './runs.ts';
import type { Sql } from './sql.ts';
import { digestName, openEnvelope, openJson, openPart, sealJson } from './content.ts';
import { previewOf } from './kept.ts';
import { type Doubt, type Source, layout } from '../digest/layout.ts';
import { type Usage } from '../triage/types.ts';
import { held, plain } from '../plain.ts';
import type { Confidential } from '../confidential.ts';
import { isCurrent, ofMessage } from './decisions.ts';

/** The Message-ID a digest is given: `.invalid` is no one's domain, so no mail from anyone else carries one. */
const DIGEST_ID = /^<digest\.[\w-]+@sift\.invalid>$/;
const newDigestId = () => `<digest.${crypto.randomUUID()}@sift.invalid>`;

/** A message that may not belong in its digest, by the decision that put it there: what the record says of its sender (`because`), or the model's reason, in a line. */
export interface Highlight extends Omit<Doubt, 'label'> {
  decision: number;
  /** The label the person gave the sender's last, for `moved`. */
  labelId?: string;
}

/** A label as its digest names it. */
interface DigestLabel {
  id: string;
  name: string;
  description: string;
  gmailLabel: string;
}

/** The ids of the labels whose mail goes in a digest, in order. */
export async function digestLabels(db: Sql): Promise<string[]> {
  const rows = await db
    .select({ id: labels.id })
    .from(labels)
    .where(and(eq(labels.digest, true), isNull(labels.removedAt)))
    .orderBy(asc(labels.position));
  return rows.map((r) => r.id);
}

/** Where the label's last digest ended, or null before its first. */
export async function lastDigestEnd(db: Sql, labelId: string): Promise<number | null> {
  const [row] = await db
    .select({ until: max(digests.until) })
    .from(digests)
    .where(eq(digests.labelId, labelId));
  return row?.until ?? null;
}

/** One message of a digest, from its record: who sent it, its subject, and when it arrived and was archived. */
export interface DigestItem {
  decisionId: number;
  accountId: string;
  messageId: string;
  from: { name?: string; address: string };
  subject: string;
  receivedAt: number;
  archivedAt: number;
}

/**
 * What a label's digest for `(since, until]` lists: mail whose decision still standing put it in the digest, was
 * Mild's own and not the person's answer, and was archived in Gmail in that window. An archive undone since is
 * not, nor mail the person has answered for since.
 */
const inWindow = (db: Sql, labelId: string, since: number, until: number) =>
  db
    .select({
      decisionId: decisions.id,
      accountId: decisions.accountId,
      messageId: decisions.messageId,
      headers: messages.headers,
      receivedAt: messages.receivedAt,
      archivedAt: actions.completedAt,
    })
    .from(decisions)
    .innerJoin(
      actions,
      and(
        eq(actions.decisionId, decisions.id),
        eq(actions.type, 'archive'),
        eq(actions.status, 'done'),
        gt(actions.completedAt, since),
        lte(actions.completedAt, until),
      ),
    )
    .innerJoin(messages, ofMessage)
    .where(
      and(
        eq(decisions.labelId, labelId),
        eq(decisions.digest, true),
        eq(decisions.carryOut, true),
        eq(decisions.outcome, 'done'),
        eq(decisions.byUser, false),
        isCurrent(db),
      ),
    );

/** Whether the label's digest for the window would list anything. Nothing is decrypted. */
export async function hasDigestItems(db: Sql, labelId: string, since: number, until: number): Promise<boolean> {
  return (await inWindow(db, labelId, since, until).limit(1)).length > 0;
}

/** What the label's digest for the window lists, newest first. */
export async function digestItems(db: Sql, labelId: string, since: number, until: number): Promise<DigestItem[]> {
  return plain(await heldItems(db, labelId, since, until));
}

/** A digest's message with what came from mail held, for the page. */
type HeldItem = Omit<DigestItem, 'from' | 'subject'> & { from: { address: Confidential; name?: Confidential }; subject: Confidential };

/** `digestItems` with what came from mail held, for the page. */
async function heldItems(db: Sql, labelId: string, since: number, until: number): Promise<HeldItem[]> {
  const rows = await inWindow(db, labelId, since, until).orderBy(desc(messages.receivedAt), desc(messages.id));
  return rows.map((r) => {
    const { fromAddress, fromName, subject } = openEnvelope(db, r.accountId, r.messageId, r);
    return {
      decisionId: r.decisionId,
      accountId: r.accountId,
      messageId: r.messageId,
      from: { address: fromAddress, ...(fromName ? { name: fromName } : {}) },
      subject,
      receivedAt: r.receivedAt,
      archivedAt: r.archivedAt!,
    };
  });
}

/** A digest written down, and how far it got. */
export interface DigestRecord {
  id: number;
  labelId: string;
  accountId: string;
  since: number;
  until: number;
  messageId: string;
  /** What may not belong: from the record as it is written down, and the model's added once it has answered. */
  highlights: Highlight[];
  /** Why the model has not said, or could not; null where it has, or was not to be asked. */
  error: string | null;
}

/** A digest's model call from before it is made until it is answered, so one cut off part-way is known. */
export const ASKING = 'cut off';

const RECORD = {
  id: digests.id,
  labelId: digests.labelId,
  accountId: digests.accountId,
  since: digests.since,
  until: digests.until,
  messageId: digests.messageId,
  highlights: digests.highlights,
  error: digests.error,
};

const fromRow = (db: Sql, { highlights, ...r }: Omit<DigestRecord, 'highlights'> & { highlights: string | null }): DigestRecord => ({
  ...r,
  highlights: highlights === null ? [] : plain(openJson<Highlight[]>(db, digestName(db, r.id), highlights)),
});

/** Close a label's window by writing its digest down, before anything is asked or put in Gmail. */
export async function startDigest(
  db: Sql,
  {
    doubts,
    ...digest
  }: { labelId: string; accountId: string; since: number; until: number; count: number; model: string | null; doubts: Highlight[]; now: number },
): Promise<DigestRecord> {
  return await db.transaction(async (tx) => {
    const [row] = await tx
      .insert(digests)
      .values({ ...digest, error: digest.model === null ? null : ASKING, messageId: newDigestId(), createdAt: digest.now })
      .returning(RECORD);
    // Sealed under the digest's id, which it has only now.
    if (doubts.length > 0) await recordHighlights(tx, row!.id, { highlights: doubts });
    return { ...fromRow(tx, row!), highlights: doubts };
  });
}

/** All that may not belong, the model's with the record's, or why the model could not say (`error`), and what that cost. */
export async function recordHighlights(
  db: Sql,
  id: number,
  { highlights, error, usage }: { highlights?: Highlight[]; error?: string | null; usage?: Usage },
): Promise<void> {
  await db
    .update(digests)
    .set({
      ...(highlights ? { highlights: sealJson(db, digestName(db, id), highlights) } : {}),
      ...(error === undefined ? {} : { error }),
      ...costOf(usage),
    })
    .where(eq(digests.id, id));
}

export async function digestInserted(db: Sql, id: number, gmailId: string, now: number): Promise<void> {
  await db.update(digests).set({ gmailId, insertedAt: now }).where(eq(digests.id, id));
}

/** Digests written down and not yet in Gmail, oldest first: a step cut off part-way, to finish. */
export async function openDigests(db: Sql): Promise<DigestRecord[]> {
  const rows = await db.select(RECORD).from(digests).where(isNull(digests.gmailId)).orderBy(asc(digests.id));
  return rows.map((r) => fromRow(db, r));
}

/** Of these messages in a mailbox, the digests Mild put there, once it knows Gmail's id for them. */
export async function knownDigests(db: Sql, accountId: string, ids: readonly string[]): Promise<Set<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ gmailId: digests.gmailId })
    .from(digests)
    .where(and(eq(digests.accountId, accountId), inArray(digests.gmailId, [...ids])));
  return new Set(rows.map((r) => r.gmailId!));
}

/** Whether a message with these headers (lowercased names) is a digest Mild wrote, by the Message-ID it gave it. */
export async function isOwnDigest(db: Sql, headers: Readonly<Record<string, string>>): Promise<boolean> {
  const id = headers['message-id']?.trim() ?? '';
  if (!DIGEST_ID.test(id)) return false;
  return (await db.select({ id: digests.id }).from(digests).where(eq(digests.messageId, id)).limit(1)).length > 0;
}

/** The label a digest is of, removed since or not. */
export async function labelOfDigest(db: Sql, labelId: string): Promise<DigestLabel> {
  const [row] = await db
    .select({ id: labels.id, name: labels.name, description: labels.description, gmailLabel: labels.gmailLabel })
    .from(labels)
    .where(eq(labels.id, labelId));
  return { ...row!, gmailLabel: row!.gmailLabel! };
}

/** What may not belong, by the decision, with the label it was said to be by its name now. */
export async function doubtsOf(db: Sql, highlights: readonly Highlight[]): Promise<Map<number, Doubt>> {
  const ids = [...new Set(highlights.flatMap((h) => h.labelId ?? []))];
  const names = new Map(
    ids.length === 0
      ? []
      : (await db.select({ id: labels.id, name: labels.name }).from(labels).where(inArray(labels.id, ids))).map((l) => [l.id, l.name] as const),
  );
  return new Map(
    highlights.map(({ decision, labelId, ...doubt }) => {
      const label = labelId === undefined ? undefined : names.get(labelId);
      return [decision, { ...doubt, ...(label ? { label } : {}) }] as const;
    }),
  );
}

/** A digest that will not go: its window opens again, and is due once there is something in it. */
export async function dropDigest(db: Sql, id: number): Promise<void> {
  await db.delete(digests).where(eq(digests.id, id));
}

type HeldMessage = Omit<HeldItem, 'decisionId'>;

/** Mail from one place, as `Source` (src/digest/layout.ts), with what came from mail held. */
interface HeldSource {
  title: Confidential;
  by: Confidential | null;
  count: number;
  conversations: HeldMessage[][];
}

/** A digest as the reader shows it: its label, and its mail as its email lays it out, with the start of what the doubtful say. */
export interface DigestShown {
  labelId: string;
  labelName: string;
  doubtful: { title: string; mail: (HeldItem & { why: Confidential; preview: Confidential | null })[] }[];
  senders: HeldSource[];
  repositories: HeldSource[];
}

/**
 * The digest Mild put into this mailbox as `gmailId`, or null for any other message, with the mail of the mailboxes `sees`
 * takes. What it lists is read again from the record, so mail answered for or put back since has left it, as the next
 * digest would leave it out, and doubtful mail the person agreed about is with the rest.
 */
export async function digestShown(db: Sql, accountId: string, gmailId: string, sees: (accountId: string) => boolean): Promise<DigestShown | null> {
  const [row] = await db
    .select(RECORD)
    .from(digests)
    .where(and(eq(digests.accountId, accountId), eq(digests.gmailId, gmailId)))
    .limit(1);
  if (!row) return null;
  const { labelId, since, until, highlights } = fromRow(db, row);
  const items = (await digestItems(db, labelId, since, until)).filter((i) => sees(i.accountId));
  const doubted = new Set(highlights.map((h) => h.decision));
  const agreed = await answered(
    db,
    items.map((i) => i.decisionId).filter((id) => doubted.has(id)),
  );
  const doubts = await doubtsOf(
    db,
    highlights.filter((h) => !agreed.has(h.decision)),
  );
  const { doubtful, senders, repositories } = layout(items, (i) => doubts.get(i.decisionId));
  const previews = await previewsOf(
    db,
    doubtful.flatMap((d) => d.mail.map((m) => m.message)),
  );
  const message = ({ decisionId: _, from, subject, ...m }: DigestItem): HeldMessage => ({ ...m, from: held(from), subject: held(subject) });
  const source = ({ title, by, count, conversations }: Source<DigestItem>): HeldSource => ({
    title: held(title),
    by: held(by),
    count,
    conversations: conversations.map((c) => c.map(message)),
  });
  return {
    labelId,
    labelName: (await labelOfDigest(db, labelId)).name,
    doubtful: doubtful.map(({ title, mail }) => ({
      title,
      mail: mail.map(({ message: m, why }) => ({
        ...message(m),
        decisionId: m.decisionId,
        why: held(why),
        preview: held(previews.get(m.decisionId) ?? null),
      })),
    })),
    senders: senders.map(source),
    repositories: repositories.map(source),
  };
}

/** Of these decisions, those the person has answered for since: only an agreement leaves a message in its digest. */
async function answered(db: Sql, doubted: readonly number[]): Promise<Set<number>> {
  if (doubted.length === 0) return new Set();
  const rows = await db
    .select({ id: feedback.decisionId })
    .from(feedback)
    .where(inArray(feedback.decisionId, [...doubted]));
  return new Set(rows.map((r) => r.id));
}

/** The start of each message's text, where Inbox keeps it, by the decision. */
async function previewsOf(db: Sql, items: readonly DigestItem[]): Promise<Map<number, string>> {
  if (items.length === 0) return new Map();
  const rows = await db
    .select({ decisionId: decisions.id, accountId: mailBodies.accountId, messageId: mailBodies.messageId, preview: mailBodies.preview })
    .from(decisions)
    .innerJoin(mailBodies, and(eq(mailBodies.accountId, decisions.accountId), eq(mailBodies.messageId, decisions.messageId)))
    .where(
      inArray(
        decisions.id,
        items.map((i) => i.decisionId),
      ),
    );
  return new Map(
    rows.flatMap((r) => (r.preview === null ? [] : [[r.decisionId, previewOf(plain(openPart(db, r.accountId, r.messageId, 'preview', r.preview))!)] as const])),
  );
}

/** Where a digest is, for the link in its email, which was written before Gmail gave it an id: null until Mild holds it as mail. */
export async function digestPlace(db: Sql, id: number): Promise<{ labelId: string; messageId: string | null; threadId: string | null } | null> {
  const [row] = await db
    .select({ labelId: digests.labelId, messageId: messages.id, threadId: messages.threadId })
    .from(digests)
    .leftJoin(messages, and(eq(messages.accountId, digests.accountId), eq(messages.id, digests.gmailId)))
    .where(eq(digests.id, id));
  return row ?? null;
}
