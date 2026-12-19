import { searchHash } from '../secrets.ts';
import { type AnyColumn, type SQL, and, or, sql } from './query.ts';
import type { Sql } from './sql.ts';

/**
 * What Inbox's search reads in mail, and how it matches: whole words, the last also as the start of one, case and accents
 * aside. The index, below, is built from the same words, so it finds what this would match and more,
 * never less.
 */

/** Longer runs are kept to their start: a word that long is a link's or a code's, and matched by its start. */
const MAX_WORD = 40;
/**
 * Starts shorter than this are not indexed: one would let through most of the mail. Such a last word is checked in the
 * text of what the words before it let through, and typed alone is matched whole.
 */
const MIN_PREFIX = 3;
/** The index holds the starts of each word up to this long; a longer start typed is looked up by its first letters, and the text checked. */
const MAX_PREFIX = 6;

/** The words of `text`: runs of letters and digits, lowercased, with accents taken off ("Café" is "cafe"). */
export function wordsOf(text: string): string[] {
  return (
    text
      .normalize('NFKD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}]+/gu) ?? []
  ).map((word) => word.slice(0, MAX_WORD));
}

/** What the index holds for these words: each whole, and each start of each from `MIN_PREFIX` letters to `MAX_PREFIX`. */
export function indexTerms(words: Iterable<string>): Set<string> {
  const terms = new Set<string>();
  for (const word of words) {
    terms.add(`=${word}`);
    for (let length = MIN_PREFIX; length <= Math.min(word.length, MAX_PREFIX); length++) terms.add(`^${word.slice(0, length)}`);
  }
  return terms;
}

/** Where in a message a word was found, besides anywhere: what `from:`, `to:`, `subject:` and `filename:` narrow to. */
type Field = 'from' | 'to' | 'subject' | 'file';
const FIELDS: readonly Field[] = ['from', 'to', 'subject', 'file'];

/** Words one message must have, in one field or anywhere: all of them, or with `phrase` one after another. */
interface Words {
  field: Field | null;
  words: string[];
  phrase: boolean;
  /** The last word may be the start of one: it was typed last, and may not be finished. */
  start: boolean;
}

/** Any one of `either` (`a OR b`, `{a b}`); with `not` (`-a`), none of them. */
interface Clause {
  either: Words[];
  not: boolean;
}

/** What Gmail's `in:` and `is:` name, as the label a message has for it. */
const PLACES: Record<string, string> = {
  inbox: 'INBOX',
  sent: 'SENT',
  spam: 'SPAM',
  trash: 'TRASH',
  unread: 'UNREAD',
  starred: 'STARRED',
  important: 'IMPORTANT',
};

/** A search as typed, as Gmail's search box reads it, of the operators Mild can answer. */
export interface Search {
  clauses: Clause[];
  /** Gmail labels a message must have, or must not (`in:sent`, `is:unread`, `-in:inbox`). */
  labels: { id: string; not: boolean }[];
  /** Spam and Trash are looked through: `in:spam`, `in:trash`, `in:anywhere`. */
  junk: boolean;
  /** `has:attachment`, or `-has:attachment`. */
  files: boolean | null;
  /** On or after, and before, in ms: `after:`, `before:`, `newer_than:`, `older_than:`. */
  after: number | null;
  before: number | null;
  /** The names `label:` gave, Mild's labels to find by name. */
  label: string[];
}

const DAY_MS = 86_400_000;
const DATE = /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})$/;
const AGO = /^(\d+)([dmy])$/;
const AGO_MS = { d: DAY_MS, m: 30 * DAY_MS, y: 365 * DAY_MS } as const;

/** A day Gmail's way (`2024/03/01`, or epoch seconds) as ms at its start, in UTC; null for anything else. */
function dayOf(value: string): number | null {
  if (/^\d{9,}$/.test(value)) return Number(value) * 1000;
  const parts = DATE.exec(value);
  return parts ? Date.UTC(Number(parts[1]), Number(parts[2]) - 1, Number(parts[3])) : null;
}

/** `"a phrase"`, `{a b}`, `-a`, `name:value` (its value quoted or grouped too), `OR`, or a word, as typed. */
const TOKEN = /(-?)(?:([a-z_]+):)?("[^"]*"?|\{[^}]*\}?|\([^)]*\)?|[^\s"{}()]+)/giy;

interface Token {
  not: boolean;
  name: string | null;
  value: string;
}

function tokensOf(typed: string): Token[] {
  const tokens: Token[] = [];
  let at = 0;
  while (at < typed.length) {
    if (/\s/.test(typed[at]!)) {
      at += 1;
      continue;
    }
    TOKEN.lastIndex = at;
    const found = TOKEN.exec(typed);
    if (!found) {
      at += 1;
      continue;
    }
    at = TOKEN.lastIndex;
    tokens.push({ not: found[1] === '-', name: found[2]?.toLowerCase() ?? null, value: found[3]! });
  }
  return tokens;
}

const FIELD_OF: Record<string, Field> = { from: 'from', to: 'to', cc: 'to', bcc: 'to', deliveredto: 'to', subject: 'subject', filename: 'file' };

/** The words of a value as typed: a quoted one a phrase, a grouped one (`{a b}`, `(a b)`) each word its own choice. */
function choicesOf(value: string, field: Field | null): Words[] {
  const quoted = value.startsWith('"');
  const grouped = value.startsWith('{') || value.startsWith('(');
  const inner = quoted || grouped ? value.slice(1).replace(/["})]$/, '') : value;
  if (grouped) return tokensOf(inner).flatMap((t) => choicesOf(t.value, t.name ? (FIELD_OF[t.name] ?? field) : field));
  const words = wordsOf(inner);
  return words.length === 0 ? [] : [{ field, words, phrase: quoted && words.length > 1, start: false }];
}

/** Null when nothing typed is something to find by. `now` is what `newer_than:` and `older_than:` count back from. */
export function searchOf(typed: string, now = 0): Search | null {
  const search: Search = { clauses: [], labels: [], junk: false, files: null, after: null, before: null, label: [] };
  let either = false;
  let narrowed = false;
  for (const { not, name, value } of tokensOf(typed)) {
    if (!not && name === null && value === 'OR') {
      either = search.clauses.length > 0;
      continue;
    }
    const term = value.toLowerCase();
    const filter = ((): boolean => {
      if (name === 'in' && term === 'anywhere') return (search.junk = true);
      if ((name === 'in' || name === 'is') && PLACES[term]) {
        if (!not && (term === 'spam' || term === 'trash')) search.junk = true;
        search.labels.push({ id: PLACES[term], not });
        return true;
      }
      if (name === 'is' && term === 'read') return (search.labels.push({ id: 'UNREAD', not: !not }), true);
      if (name === 'has' && term === 'attachment') return ((search.files = !not), true);
      if (name === 'label' && !not) return (search.label.push(value.replace(/^"|"$/g, '')), true);
      const ago = AGO.exec(term);
      if (ago && (name === 'newer_than' || name === 'older_than')) {
        const at = now - Number(ago[1]) * AGO_MS[ago[2] as keyof typeof AGO_MS];
        if (name === 'newer_than') search.after = Math.max(search.after ?? at, at);
        else search.before = Math.min(search.before ?? at, at);
        return true;
      }
      const day = dayOf(term);
      if (day !== null && (name === 'after' || name === 'newer')) return ((search.after = Math.max(search.after ?? day, day)), true);
      if (day !== null && (name === 'before' || name === 'older')) return ((search.before = Math.min(search.before ?? day, day)), true);
      return false;
    })();
    if (filter) {
      narrowed = true;
      either = false;
      continue;
    }
    const field = name === null ? null : (FIELD_OF[name] ?? null);
    // An operator Mild does not know is words to find, as Gmail finds them.
    const choices = choicesOf(field === null && name !== null ? `${name} ${value}` : value, field);
    if (choices.length === 0) continue;
    const last = search.clauses.at(-1);
    if (either && last && !last.not && !not) last.either.push(...choices);
    else search.clauses.push({ either: choices, not });
    either = false;
  }
  const last = search.clauses.at(-1);
  const lastWords = last && !last.not && !/["})]\s*$/.test(typed) ? last.either.at(-1) : undefined;
  if (last && lastWords) {
    const word = lastWords.words.at(-1)!;
    const alone = search.clauses.length === 1 && last.either.length === 1 && lastWords.words.length === 1;
    // A short word typed alone would let through most of the mail as a start: it is matched whole.
    lastWords.start = word.length >= MIN_PREFIX || !alone;
  }
  return search.clauses.length > 0 || narrowed ? search : null;
}

/** Whether a search finds by words, which only a message whose text is kept can be: every other filter is in its record. */
export const byWords = (search: Search) => search.clauses.some((c) => !c.not);

/** The words a search found by, each whole or as a start, to mark where they are in what it found. */
export const foundWords = (search: Search): { word: string; start: boolean }[] =>
  search.clauses
    .filter((c) => !c.not)
    .flatMap((c) => c.either.flatMap((w) => w.words.map((word, i) => ({ word, start: w.start && i === w.words.length - 1 }))));

/** The terms a message's index must hold for it to have `words`, in a version 2 index, or in one before fields were (`SEARCH_VERSION`). */
function termsOf(words: Words, fielded: boolean): string[] {
  const field = fielded && words.field ? words.field : '';
  const whole = words.start ? words.words.slice(0, -1) : words.words;
  const start = words.start ? words.words.at(-1)! : null;
  return [
    ...new Set([...whole.map((w) => `${field}=${w}`), ...(start !== null && start.length >= MIN_PREFIX ? [`${field}^${start.slice(0, MAX_PREFIX)}`] : [])]),
  ];
}

/** A message's words, each field in order, as search reads them. */
export type Read = Record<Field | 'text', string[]>;

/** The words of a message, by where they are. */
export function readOf(m: Searched): Read {
  return {
    from: wordsOf(`${m.fromName ?? ''} ${m.fromAddress}`),
    to: wordsOf(m.to.map((a) => `${a.name ?? ''} ${a.address}`).join('\n')),
    subject: wordsOf(m.subject),
    file: wordsOf(m.files.join('\n')),
    text: wordsOf(m.text),
  };
}

/** Whether `word` is the `i`th of `words`, or the start typed of the last. */
const isWord = (words: Words, word: string | undefined, i: number) =>
  word !== undefined && (word === words.words[i] || (words.start && i === words.words.length - 1 && word.startsWith(words.words[i]!)));

/** Where in `read` the phrase `words` starts, or -1. */
const phraseAt = (read: readonly string[], words: Words) => read.findIndex((_, at) => words.words.every((_, i) => isWord(words, read[at + i], i)));

/** Whether `read`, in one place, has `words`: in order for a phrase, the last perhaps as a start. */
function holds(read: readonly string[], words: Words): boolean {
  if (words.phrase) return phraseAt(read, words) !== -1;
  return words.words.every((_, i) => read.some((word) => isWord(words, word, i)));
}

/** Whether a message, read as `readOf` reads it, matches the words of `search`; its other filters are in its record. */
export function matches(read: Read, search: Search): boolean {
  const has = (words: Words) => {
    if (words.field) return holds(read[words.field], words);
    if (words.phrase) return Object.values(read).some((place) => holds(place, words));
    return holds(Object.values(read).flat(), words);
  };
  return search.clauses.every((clause) => clause.either.some(has) !== clause.not);
}

/** A row's worth of text, two lines on a phone, and how much of it comes before the match, which must show on a desktop's one line. */
const EXCERPT_CHARS = 240;
const BEFORE_MATCH_CHARS = 45;

/** The part of a message's `text`, on one line, where `search` first finds it, or null when it was found by something else: its sender, its subject. */
export function excerptOf(text: string, search: Search): string | null {
  const wanted = search.clauses
    .filter((c) => !c.not)
    .flatMap((c) => c.either)
    .filter((words) => words.field === null);
  if (wanted.length === 0) return null;
  const line = text.replace(/\s+/g, ' ').trim();
  const runs = [...line.matchAll(/[\p{L}\p{N}\p{M}]+/gu)];
  // Most words have no accents to take off, which is nearly all of what reading a long message again would cost.
  const read = runs.map(([run]) => (/^[a-z0-9]+$/i.test(run) ? run.toLowerCase().slice(0, MAX_WORD) : (wordsOf(run)[0] ?? '')));
  const places = wanted
    .map((words) => (words.phrase ? phraseAt(read, words) : read.findIndex((word) => words.words.some((_, i) => isWord(words, word, i)))))
    .filter((at) => at !== -1);
  if (places.length === 0) return null;
  const { index } = runs[Math.min(...places)]!;
  if (index <= BEFORE_MATCH_CHARS) return line.slice(0, EXCERPT_CHARS);
  // From the start of a word, where one starts in reach.
  const space = line.indexOf(' ', index - BEFORE_MATCH_CHARS);
  const from = space !== -1 && space < index ? space + 1 : index;
  return `…${line.slice(from, from + EXCERPT_CHARS)}`;
}

/**
 * A message's search index is a Bloom filter: each term (`indexTerms`) sets the bits its keyed hash names, so the database
 * can tell a message that may have a word from one that has not, and learns no word. Its size is the power of two that
 * gives each term about `BITS_PER_TERM` bits, so one in a few hundred to one in tens of thousands of messages a term
 * would not find passes for it, and the text is read to drop those (docs/security.md, docs/inbox.md).
 */
const HASHES = 7;
const BITS_PER_TERM = 12;
const MIN_BITS = 1024;
/** 4 KB: past about 2,700 terms (a long newsletter) more of them pass by chance, and their text is read to drop them. */
const MAX_BITS = 32_768;

/** What a message is found by: its text, its sender's name and address, its recipients', its subject and its files' names. */
export interface Searched {
  text: string;
  fromName: string | null;
  fromAddress: string;
  to: readonly { address: string; name?: string | null | undefined }[];
  subject: string;
  files: readonly string[];
}

/** The names of the files a message lists, for its index: not the pictures its HTML draws. */
export const fileNames = (files: readonly { name: string; cid?: string | undefined }[] | null | undefined) =>
  (files ?? []).filter((f) => f.cid === undefined).map((f) => f.name);

/**
 * Which index a message has: 2 holds its recipients and files' names, and each field's words again under its name
 * (`from=ada`). A search reads one before that (1) by its words alone, and the pass makes it again (`indexKept`).
 */
export const SEARCH_VERSION = 2;

/** What the index holds for a message: `indexTerms` of all its words, and of each field's under the field's name. */
export function messageTerms(read: Read): Set<string> {
  const terms = indexTerms(Object.values(read).flat());
  for (const field of FIELDS) for (const term of indexTerms(read[field])) terms.add(`${field}${term}`);
  return terms;
}

/** The bits a term sets, before they are folded into a filter's size: the low bits of each, so one hash serves every size. */
function hashesOf(db: Sql, term: string): number[] {
  if (db.person === null) throw new Error('Only a person’s handle indexes their mail.');
  const hash = searchHash(db.keys, db.person, term);
  return Array.from({ length: HASHES }, (_, i) => hash.readUInt32BE(i * 4));
}

/** The index of one message, as `mail_bodies.search` holds it. */
export const searchIndex = (db: Sql, message: Searched): Uint8Array => bloomOf(db, messageTerms(readOf(message)));

/** A filter holding `terms`. Bit n is bit n % 8 of byte n / 8, as Postgres's `get_bit` reads it. */
export function bloomOf(db: Sql, terms: ReadonlySet<string>): Uint8Array {
  let bits = MIN_BITS;
  while (bits < terms.size * BITS_PER_TERM && bits < MAX_BITS) bits *= 2;
  const index = new Uint8Array(bits / 8);
  for (const term of terms)
    for (const hash of hashesOf(db, term)) {
      const bit = hash & (bits - 1);
      index[bit >> 3]! |= 1 << (bit & 7);
    }
  return index;
}

/**
 * True of every message whose index `column`, of `version`, says may have the words `search` finds by, and of some
 * that do not; false of a null one. A `-word` is left to the text: an index cannot say a word is missing.
 */
export function mayMatch(db: Sql, column: AnyColumn, version: AnyColumn, search: Search): SQL | undefined {
  // Undefined where the index can rule nothing out: a start too short to be indexed, typed alone.
  const words = (w: Words): SQL | undefined => {
    const loose = termsOf(w, false);
    if (loose.length === 0) return undefined;
    if (w.field === null) return mayHold(db, column, loose);
    return or(
      and(sql`${version} >= ${SEARCH_VERSION}`, mayHold(db, column, termsOf(w, true))),
      and(sql`${version} < ${SEARCH_VERSION}`, mayHold(db, column, loose)),
    );
  };
  const clause = (c: Clause) => {
    const each = c.either.map(words);
    return each.includes(undefined) ? undefined : or(...each);
  };
  return and(...search.clauses.filter((c) => !c.not).map(clause));
}

/** True of every filter in `column` that holds all of `terms`, and of some that do not; false of a null one. */
export function mayHold(db: Sql, column: AnyColumn, terms: readonly string[]): SQL {
  return and(
    ...terms.flatMap((term) => hashesOf(db, term).map((hash) => sql`get_bit(${column}, (${hash}::bigint & (octet_length(${column}) * 8 - 1))::integer) = 1`)),
  )!;
}
