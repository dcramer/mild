import type { GmailApi } from '../gmail/api.ts';
import { NOT_MAIL, toFacts } from '../gmail/sync.ts';
import { heldText, keepText, recordFound } from '../store/kept.ts';
import { storedFacts } from '../store/messages.ts';
import { and, eq, inArray, mailBodies, messages } from '../store/query.ts';
import type { Sql } from '../store/sql.ts';
import { textOf } from './bodies.ts';

/** Messages a search of Gmail lists a page, each new one read for its headers: at most 400 units. */
const PAGE = 20;

/** What the person typed, for mail received before `before`, where Inbox keeps no text. Gmail takes epoch seconds. */
const olderQuery = (q: string, before: number) => `${q} before:${Math.floor(before / 1000)} -in:drafts -in:chats`;

/**
 * A page of what Gmail finds for `q` received before `before`, newest first: each message Mild never recorded is read for
 * its headers (20 units) and recorded, decided (`recordFound`), so the list draws it from the record and nothing reads it
 * again. Spam and Trash are not searched, nor recorded. Returns every id the page found and where the next one starts.
 */
export async function findOlder(
  deps: { db: Sql; api: Pick<GmailApi, 'searchMail' | 'getMetadata'>; now: number },
  accountId: string,
  search: { q: string; before: number; pageToken?: string },
): Promise<{ ids: string[]; next: string | null }> {
  const { db, api, now } = deps;
  const page = await api.searchMail(olderQuery(search.q, search.before), PAGE, search.pageToken);
  const known =
    page.ids.length === 0
      ? new Set<string>()
      : new Set(
          (
            await db
              .select({ id: messages.id })
              .from(messages)
              .where(and(eq(messages.accountId, accountId), inArray(messages.id, page.ids)))
          ).map((m) => m.id),
        );
  const found = [];
  for (const id of page.ids) {
    if (known.has(id)) continue;
    const raw = await api.getMetadata(id);
    const facts = raw && !raw.labelIds.some((l) => NOT_MAIL.includes(l)) ? toFacts(accountId, raw) : null;
    if (facts) found.push(facts);
  }
  await recordFound(db, accountId, found, now);
  return { ids: page.ids, next: page.nextPageToken ?? null };
}

/**
 * Keep the text of a message the person opened that Inbox holds none of: one a search of Gmail found beyond the window,
 * or inbox mail the pass has not read yet. Read whole once (60 units, none when Mild read it in the last month) and kept
 * outside the window too. Returns false when there is nothing to keep it for: Inbox is off, or Mild never recorded it.
 */
export async function keepOpened(db: Sql, api: Pick<GmailApi, 'getContent'>, accountId: string, messageId: string, now: number): Promise<boolean> {
  const [kept] = await db
    .select({ id: mailBodies.messageId })
    .from(mailBodies)
    .where(and(eq(mailBodies.accountId, accountId), eq(mailBodies.messageId, messageId)));
  if (kept) return true;
  if (!(await storedFacts(db, accountId, messageId))) return false;
  const text = (await heldText(db, accountId, messageId)) ?? textOf(await api.getContent(messageId));
  return await keepText(db, accountId, messageId, text, now, true);
}
