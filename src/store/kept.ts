import { and, count, eq, inArray, isNull, lt, mailBodies, messages, notExists, or, preferences, readBodies, sql } from './query.ts';
import type { Sql } from './sql.ts';
import { openEnvelope, openPart, sealPart } from './content.ts';
import { SEARCH_VERSION, type Searched, fileNames, searchIndex } from './search.ts';
import { plain } from '../plain.ts';
import { insertMessages } from './messages.ts';
import type { ContentFacts } from '../triage/facts.ts';
import { type Attachment, heldContent } from '../gmail/body.ts';
import type { Address, MessageFacts } from '../triage/types.ts';

/**
 * Runs `write` only while Inbox is on, holding a share lock on the person's preferences: turning Inbox off waits for a write
 * under way, and its delete finds it; once it is off, nothing is written. Null when it was off.
 */
async function whileInboxOn<T>(db: Sql, write: (tx: Sql) => Promise<T>): Promise<T | null> {
  return await db.transaction(async (tx) => {
    const [on] = await tx.select({ mail: preferences.mail }).from(preferences).for('share');
    return on?.mail ? await write(tx) : null;
  });
}

/** A message's text as Inbox keeps it: all of its readable text, its HTML part, and what reading it whole showed. */
export interface Text {
  text: string;
  html: string | null;
  /** Kept in Inbox's copy alone. Absent when not known: a message read before Mild kept them. */
  attachments?: Attachment[];
  read: ContentFacts;
}

/** `from` and `subject` are the message's, for its search index with the text. */
const PREVIEW_CHARS = 400;
/** How much text is searched for links to leave out: a newsletter's plain part can open with several lines of them. */
const PREVIEW_SCANNED = 2000;

/** Characters newsletters pad their opening with, so that a mail app's preview shows nothing after it. */
const UNSEEN = /\u034f|[\u00ad\u200b-\u200f\u2060\ufeff]/g;

/**
 * The start of a message's text on one line, as a list shows it under the subject, without its addresses: a plain part
 * writes a link as `[Shop](https://…)`, `Shop [https://…]` or `Shop ( https://… )`, which leaves only the words, and one
 * made from HTML draws its pictures and tables in marks (`![Logo](`, `--- |`) and pads itself with unseen characters. Run
 * again over a preview kept before it left them out.
 */
export const previewOf = (text: string): string =>
  text
    .slice(0, PREVIEW_SCANNED)
    .replace(UNSEEN, '')
    .replace(/!\[[^\]\n]*\](?:\([^)\s]*\)?)?/g, ' ')
    .replace(/\[([^\]\n]*)\]\(\s*https?:\/\/[^\s)]*\s*\)/gi, '$1')
    .replace(/[[(<]\s*https?:\/\/[^\s\])>]*\s*[\])>]/gi, ' ')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/\[([^[\]\n]*)\]\((?=\s|$)/g, '$1')
    .replace(/(?<=^|\s)(?:[|[\](){}]+|[-=_*#]{2,})(?=\s|$)/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, PREVIEW_CHARS)
    .trim();

/** What a message's index is made from besides its text and its files. */
type Envelope = Omit<Searched, 'text' | 'files'>;

const bodyOf = (db: Sql, accountId: string, messageId: string, text: Text, envelope: Envelope, now: number) => ({
  accountId,
  messageId,
  bodyText: sealPart(db, accountId, messageId, 'text', text.text)!,
  bodyHtml: sealPart(db, accountId, messageId, 'html', text.html),
  attachments: text.attachments ? sealPart(db, accountId, messageId, 'attachments', JSON.stringify(text.attachments)) : null,
  picturesDue: drawsPictures(text.attachments ?? []),
  preview: sealPart(db, accountId, messageId, 'preview', previewOf(text.text)),
  search: searchIndex(db, { ...envelope, text: text.text, files: fileNames(text.attachments) }),
  searchVersion: SEARCH_VERSION,
  fetchedAt: now,
});

/** What a recorded message's index is made from besides its text: its sender, recipients and subject, from its encrypted headers. */
async function envelopeOf(db: Sql, accountId: string, messageId: string): Promise<Envelope> {
  const [row] = await db
    .select({ headers: messages.headers })
    .from(messages)
    .where(and(eq(messages.accountId, accountId), eq(messages.id, messageId)));
  // Text is kept only of a recorded message (`mail_bodies` references it).
  const opened = openEnvelope(db, accountId, messageId, row!);
  return envelopeFor(opened);
}

/** The parts of an opened record's headers its index is made from. */
const envelopeFor = (opened: { fromName: unknown; fromAddress: unknown; subject: unknown; to: unknown; cc: unknown }): Envelope => {
  const { fromName, fromAddress, subject, to, cc } = plain(
    opened as { fromName: string | null; fromAddress: string; subject: string; to: Address[]; cc: Address[] },
  );
  return { fromName, fromAddress, subject, to: [...to, ...cc] };
};

/**
 * Record mail Inbox copies and Mild does not triage, with its text: mail from before Mild was connected, mail that never
 * reached the inbox, the person's own. Decided already, so it is never in the triage queue; going through the inbox still
 * decides what of it is in the inbox. Only while Inbox is on. Safe to repeat. Returns false when Inbox was off.
 */
export async function recordKept(db: Sql, accountId: string, mail: { facts: MessageFacts; text: Text }, now: number): Promise<boolean> {
  const { facts: m } = mail;
  const kept = await whileInboxOn(db, async (tx) => {
    await insertMessages(tx, accountId, [m], now, { decided: true, read: mail.text.read });
    await tx
      .insert(mailBodies)
      .values(
        bodyOf(
          tx,
          accountId,
          m.messageId,
          mail.text,
          { fromName: m.from.name ?? null, fromAddress: m.from.address, subject: m.subject, to: [...m.to, ...m.cc] },
          now,
        ),
      )
      .onConflictDoNothing();
    return true;
  });
  return kept === true;
}

/**
 * Record what a search of Gmail beyond Inbox's window found that Mild never recorded, from its headers, decided like
 * `recordKept`'s. Only while Inbox is on. Returns false when Inbox was off.
 */
export async function recordFound(db: Sql, accountId: string, found: readonly MessageFacts[], now: number): Promise<boolean> {
  const kept = await whileInboxOn(db, async (tx) => {
    await insertMessages(tx, accountId, found, now, { decided: true });
    return true;
  });
  return kept === true;
}

/**
 * Keep the text of a message Mild has recorded, and add what reading it whole showed to its facts. `opened`: the person
 * opened it, so it is kept outside the window too (`openedAt`). Only while Inbox is on. Returns false when Inbox was off.
 */
export async function keepText(db: Sql, accountId: string, messageId: string, text: Text, now: number, opened = false): Promise<boolean> {
  const kept = await whileInboxOn(db, async (tx) => {
    const envelope = await envelopeOf(tx, accountId, messageId);
    await tx
      .insert(mailBodies)
      .values({ ...bodyOf(tx, accountId, messageId, text, envelope, now), ...(opened ? { openedAt: now } : {}) })
      .onConflictDoNothing();
    await tx
      .update(messages)
      .set({ facts: sql`${messages.facts} || ${JSON.stringify(text.read)}::jsonb` })
      .where(and(eq(messages.accountId, accountId), eq(messages.id, messageId)));
    return true;
  });
  return kept === true;
}

/**
 * How long the text of a message read with Inbox off is kept from when it was read: what a model call tried again, an answer
 * or a look in For review needs within a month, with no second read of Gmail. Past it, an answer is kept without the text.
 */
export const READ_KEEP_DAYS = 30;

/**
 * Keep the text of a message Mild read whole with Inbox off, for `READ_KEEP_DAYS`, and add what reading it showed to its facts,
 * which also says it was read (`neverRead`). Safe to repeat.
 */
export async function keepRead(db: Sql, accountId: string, messageId: string, text: Text, now: number): Promise<void> {
  await db.transaction(async (tx) => {
    await tx
      .insert(readBodies)
      .values({
        accountId,
        messageId,
        bodyText: sealPart(tx, accountId, messageId, 'text', text.text)!,
        bodyHtml: sealPart(tx, accountId, messageId, 'html', text.html),
        fetchedAt: now,
      })
      .onConflictDoNothing();
    await tx
      .update(messages)
      .set({ facts: sql`${messages.facts} || ${JSON.stringify(text.read)}::jsonb` })
      .where(and(eq(messages.accountId, accountId), eq(messages.id, messageId)));
  });
}

/** Delete the text of mail read before `cutoff`, every mailbox's. Returns how many went. */
export async function purgeRead(db: Sql, cutoff: number): Promise<number> {
  return (await db.delete(readBodies).where(lt(readBodies.fetchedAt, cutoff)).returning({ id: readBodies.messageId })).length;
}

/**
 * Of `ids`, the recorded messages Mild has never read whole: no text held, and no fact only the whole message gives. One read
 * of them is their first.
 */
export async function neverRead(db: Sql, accountId: string, ids: readonly string[]): Promise<string[]> {
  if (ids.length === 0) return [];
  const none = (table: typeof readBodies | typeof mailBodies) =>
    notExists(
      db
        .select({ one: sql`1` })
        .from(table)
        .where(and(eq(table.accountId, messages.accountId), eq(table.messageId, messages.id))),
    );
  const rows = await db
    .select({ id: messages.id })
    .from(messages)
    .where(
      and(
        eq(messages.accountId, accountId),
        inArray(messages.id, [...ids]),
        sql`${messages.facts} -> 'hasAttachments' IS NULL`,
        none(readBodies),
        none(mailBodies),
      ),
    );
  return rows.map((r) => r.id);
}

/** Fewer than this and an average says more about those messages than about the person's mail. */
const ENOUGH = 20;

/** What the text and HTML of one of the person's messages take to keep, in bytes, on average; null with too few to say. */
export async function keptSize(db: Sql): Promise<number | null> {
  let bytes = 0;
  let n = 0;
  for (const table of [mailBodies, readBodies]) {
    const [row] = await db
      .select({
        bytes: sql<number>`coalesce(sum(octet_length(${table.bodyText}) + coalesce(octet_length(${table.bodyHtml}), 0)), 0)`.mapWith(Number),
        n: count(),
      })
      .from(table);
    bytes += row?.bytes ?? 0;
    n += row?.n ?? 0;
  }
  return n >= ENOUGH ? bytes / n : null;
}

const READ = ['hasAttachments', 'words', 'trackingPixel', 'linkHosts', 'trackedLinks', 'linksOffDomain'] as const;

/**
 * The text Mild holds of a recorded message, so reading it costs Gmail nothing, with what reading it whole showed: Inbox's copy,
 * or else what it read with Inbox off in the last `READ_KEEP_DAYS`. Null when it holds none; empty when the message had gone.
 */
export async function heldText(db: Sql, accountId: string, messageId: string): Promise<Text | null> {
  for (const table of [mailBodies, readBodies]) {
    const [row] = await db
      .select({ text: table.bodyText, html: table.bodyHtml, facts: messages.facts })
      .from(table)
      .innerJoin(messages, and(eq(messages.accountId, table.accountId), eq(messages.id, table.messageId)))
      .where(and(eq(table.accountId, accountId), eq(table.messageId, messageId)));
    if (!row) continue;
    const read: Record<string, unknown> = { hasAttachments: false };
    for (const key of READ) if (row.facts[key] !== undefined) read[key] = row.facts[key];
    return {
      text: plain(openPart(db, accountId, messageId, 'text', row.text)) ?? '',
      html: plain(openPart(db, accountId, messageId, 'html', row.html)),
      read: read as unknown as ContentFacts,
    };
  }
  return null;
}

/** What an example keeps of a message's held text, sealed: the model's share of it and its HTML. Null when none is held. */
export async function exampleText(db: Sql, accountId: string, messageId: string): Promise<{ bodyText: string; bodyHtml: string | null } | null> {
  const held = await heldText(db, accountId, messageId);
  // A message gone from Gmail was kept empty.
  if (!held || (held.text === '' && held.html === null)) return null;
  return {
    bodyText: sealPart(db, accountId, messageId, 'text', heldContent(held.text, held.html, held.read).text)!,
    bodyHtml: sealPart(db, accountId, messageId, 'html', held.html),
  };
}

/** Read at once, a pass at a time: each is its text decrypted and a few thousand keyed hashes, about 3 ms. */
const INDEX_BATCH = 100;

/** Kept text with no search index or preview: what the pass fills in. */
const unfinished = () => or(isNull(mailBodies.search), lt(mailBodies.searchVersion, SEARCH_VERSION), isNull(mailBodies.preview));

/** Whether kept text waits for a search index or a preview. */
export async function searchDue(db: Sql, accountId: string): Promise<boolean> {
  const [row] = await db
    .select({ one: sql`1` })
    .from(mailBodies)
    .where(and(eq(mailBodies.accountId, accountId), unfinished()))
    .limit(1);
  return row !== undefined;
}

/**
 * Index, and give a preview to, up to `most` kept messages that have none, stopping once `over`. Safe to repeat: each is written only while it has none. Returns how many it went through.
 */
export async function indexKept(db: Sql, accountId: string, most: number, over: () => boolean): Promise<number> {
  let done = 0;
  while (done < most && !over()) {
    const rows = await db
      .select({
        messageId: mailBodies.messageId,
        text: mailBodies.bodyText,
        indexed: sql<boolean>`${mailBodies.search} IS NOT NULL AND ${mailBodies.searchVersion} >= ${SEARCH_VERSION}`,
        previewed: sql<boolean>`${mailBodies.preview} IS NOT NULL`,
        headers: messages.headers,
        attachments: mailBodies.attachments,
      })
      .from(mailBodies)
      .innerJoin(messages, and(eq(messages.accountId, mailBodies.accountId), eq(messages.id, mailBodies.messageId)))
      .where(and(eq(mailBodies.accountId, accountId), unfinished()))
      .limit(Math.min(INDEX_BATCH, most - done));
    if (rows.length === 0) break;
    await db.transaction(async (tx) => {
      for (const r of rows) {
        const text = plain(openPart(tx, accountId, r.messageId, 'text', r.text)) ?? '';
        const opened = r.indexed ? null : openEnvelope(tx, accountId, r.messageId, { headers: r.headers });
        const files = opened ? plain(openPart(tx, accountId, r.messageId, 'attachments', r.attachments)) : null;
        const search = opened
          ? searchIndex(tx, { ...envelopeFor(opened), text, files: fileNames(files === null ? null : (JSON.parse(files) as Attachment[])) })
          : undefined;
        const preview = r.previewed ? undefined : sealPart(tx, accountId, r.messageId, 'preview', previewOf(text));
        await tx
          .update(mailBodies)
          .set({ ...(search ? { search, searchVersion: SEARCH_VERSION } : {}), ...(preview ? { preview } : {}) })
          .where(and(eq(mailBodies.accountId, accountId), eq(mailBodies.messageId, r.messageId), unfinished()));
      }
    });
    done += rows.length;
  }
  return done;
}

/**
 * The files of a message whose text Inbox keeps, as a read of it listed them: null when they were not kept with it, and
 * undefined when Inbox keeps none of the message.
 */
export async function keptAttachments(db: Sql, accountId: string, messageId: string): Promise<Attachment[] | null | undefined> {
  const [row] = await db
    .select({ attachments: mailBodies.attachments })
    .from(mailBodies)
    .where(and(eq(mailBodies.accountId, accountId), eq(mailBodies.messageId, messageId)));
  if (!row) return undefined;
  const opened = plain(openPart(db, accountId, messageId, 'attachments', row.attachments));
  return opened === null ? null : (JSON.parse(opened) as Attachment[]);
}

/** The files a reader is shown and a forward carries: not the pictures the message's HTML draws. */
export const listed = (files: readonly Attachment[]) => files.filter((f) => f.cid === undefined);

/** Keep the files a read of the message listed, with its text; the pass then indexes it again with their names. */
export async function keepAttachments(db: Sql, accountId: string, messageId: string, attachments: readonly Attachment[]): Promise<void> {
  await db
    .update(mailBodies)
    .set({
      attachments: sealPart(db, accountId, messageId, 'attachments', JSON.stringify(attachments)),
      picturesDue: drawsPictures(attachments),
      searchVersion: 1,
    })
    .where(and(eq(mailBodies.accountId, accountId), eq(mailBodies.messageId, messageId)));
}

const drawsPictures = (files: readonly Attachment[]) => files.some((f) => f.cid !== undefined);

/** A picture a message's HTML draws, by its Content-ID. */
export interface Picture {
  type: string;
  data: Buffer;
}

/** Whether kept text waits for its pictures (`keepPictures`, src/work/pictures.ts). */
export async function picturesDue(db: Sql, accountId: string): Promise<boolean> {
  const [row] = await db
    .select({ one: sql`1` })
    .from(mailBodies)
    .where(and(eq(mailBodies.accountId, accountId), eq(mailBodies.picturesDue, true)))
    .limit(1);
  return row !== undefined;
}

/** Up to `most` messages whose pictures are still to fetch, each with the ones its HTML draws. */
export async function waitingForPictures(db: Sql, accountId: string, most: number): Promise<{ messageId: string; drawn: Attachment[] }[]> {
  const rows = await db
    .select({ messageId: mailBodies.messageId, attachments: mailBodies.attachments })
    .from(mailBodies)
    .where(and(eq(mailBodies.accountId, accountId), eq(mailBodies.picturesDue, true)))
    .limit(most);
  return rows.map((r) => ({
    messageId: r.messageId,
    drawn: (JSON.parse(plain(openPart(db, accountId, r.messageId, 'attachments', r.attachments)) ?? '[]') as Attachment[]).filter((f) => f.cid !== undefined),
  }));
}

/** Keep a message's pictures with its text, while it is still kept. */
export async function keepPictures(db: Sql, accountId: string, messageId: string, pictures: ReadonlyMap<string, Picture>): Promise<void> {
  const stored = Object.fromEntries([...pictures].map(([cid, p]) => [cid, { type: p.type, data: p.data.toString('base64') }]));
  await db
    .update(mailBodies)
    .set({ pictures: sealPart(db, accountId, messageId, 'pictures', JSON.stringify(stored)), picturesDue: false })
    .where(and(eq(mailBodies.accountId, accountId), eq(mailBodies.messageId, messageId)));
}

/** The pictures kept of a message, by their Content-IDs, lowercased as its HTML is matched. */
export async function keptPictures(db: Sql, accountId: string, messageId: string): Promise<Map<string, Picture>> {
  const [row] = await db
    .select({ pictures: mailBodies.pictures })
    .from(mailBodies)
    .where(and(eq(mailBodies.accountId, accountId), eq(mailBodies.messageId, messageId)));
  const opened = plain(openPart(db, accountId, messageId, 'pictures', row?.pictures ?? null));
  if (opened === null) return new Map();
  const stored = JSON.parse(opened) as Record<string, { type: string; data: string }>;
  return new Map(Object.entries(stored).map(([cid, p]) => [cid.toLowerCase(), { type: p.type, data: Buffer.from(p.data, 'base64') }]));
}
