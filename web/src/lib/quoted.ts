/** "On Tue, 3 Nov 2026 at 10:00, Ada <ada@example.org> wrote:", over as many as three lines, or Zoho's "---- On … wrote ----". */
const WROTE = /^-*\s?On\s.+\swrote\s?(?::|-+)$/;
const WROTE_START = /^-*\s?On\s/;
/** Outlook's, then the message it answers, unquoted. */
const DIVIDER = /^-{2,}\s*Original (?:Message|Appointment)\s*-{2,}$/i;
/** Outlook's rule over its head, in whatever language; Mailman's, the same, is over a list's name. */
const RULE = /^_{10,}$/;
const FIELD = /^\p{L}{2,10}\s?:\s/u;
/** Outlook's head of the message it answers, without a divider. */
const HEAD = /^From:\s/;
const HEAD_NEXT = /^(?:Sent|Date):\s/;
const FORWARDED = /^(?:-+ ?Forwarded message ?-+|Begin forwarded message:)$/i;
const FORWARD_SUBJECT = /^\s*fwd?:/i;
/** What starts a list's footer: a signature's "--", Mailman's rule, Groups.io's two. */
const FOOTER = /^(?:--|_{10,}|_\._,_\._,_|(?:-=)+-?)$/;
/** A company's notice, added under everything on its way out. */
const NOTICE = /\b(?:e-?mail|message|communication|transmission)\b.*\b(?:confidential|privileged|intended)\b|\bconfidentiality notice\b/i;
/** What Mild ends a text it cut short with (`cut`, src/gmail/body.ts). */
const CUT = '[truncated]';

/** The most lines a signature runs to: more under a "--" line are the message itself, as a mail program reads them. */
const SIGNATURE_LINES = 12;

const isQuoted = (line: string | undefined) => line?.startsWith('>') === true;

/** How many lines from `i` say whose the history is; 0 if they do not. */
function attribution(lines: readonly string[], i: number): number {
  if (!WROTE_START.test(lines[i] ?? '')) return 0;
  return [1, 2, 3].find((n) => WROTE.test(lines.slice(i, i + n).join(' '))) ?? 0;
}

function isHead(lines: readonly string[], i: number): boolean {
  const line = lines[i] ?? '';
  if (RULE.test(line)) return FIELD.test(lines.slice(i + 1).find((next) => next !== '') ?? '');
  return DIVIDER.test(line) || (HEAD.test(line) && lines.slice(i + 1, i + 4).some((next) => HEAD_NEXT.test(next)));
}

/** The first line from `i` on that is not history. */
function historyEnd(lines: readonly string[], i: number): number {
  let at = i;
  while (at < lines.length) {
    const line = lines[at] ?? '';
    if (isHead(lines, at)) return lines.length;
    const n = line === '' || line === CUT || isQuoted(line) ? 1 : attribution(lines, at);
    if (n === 0) return at;
    at += n;
  }
  return at;
}

function isFooter(lines: readonly string[]): boolean {
  const said = lines.filter((line) => line !== '');
  return said.length <= SIGNATURE_LINES + 1 && (FOOTER.test(said[0] ?? '') || NOTICE.test(said.slice(0, 3).join(' ')));
}

/** The history that ends a message, or that only a footer follows: where it starts, and where it ends. Null if there is none to fold. */
function historyIn(lines: readonly string[], forward: boolean): { start: number; end: number } | null {
  const lastQuoted = lines.findLastIndex(isQuoted);
  /** The sender wrote more than a greeting above line `i`, and none of it is history. */
  const above = (i: number) => {
    const before = lines.slice(0, i);
    return before.filter((line) => line !== '').length >= 2 && before.every((line, j) => !isQuoted(line) && attribution(lines, j) === 0 && !isHead(lines, j));
  };
  for (const [i, line] of lines.entries()) {
    const head = isHead(lines, i);
    // Outlook heads a forward as it heads a reply's history: only its subject says which.
    if (FORWARDED.test(line) || (forward && head)) return null;
    const n = attribution(lines, i);
    const next = lines.slice(i + n).find((l) => l !== '');
    let end = -1;
    if (head || (isQuoted(line) && !isQuoted(lines[i - 1])) || (n > 0 && isQuoted(next))) end = historyEnd(lines, i);
    // HTML read as text has no marks: an address and a date in the line that says whose it is, and no quote after it.
    else if (n > 0 && lastQuoted < i && /\d.*@|@.*\d/.test(lines.slice(i, i + n).join(' '))) {
      const footer = lines.findLastIndex((l, j) => j >= i + n && FOOTER.test(l));
      end = footer !== -1 && isFooter(lines.slice(footer)) ? footer : lines.length;
    }
    if (end === -1 || (end < lines.length && !isFooter(lines.slice(end)) && !(above(i) && lastQuoted < end))) continue;
    return lines.slice(0, i).every((l) => l === '') ? null : { start: i, end };
  }
  return null;
}

/** Where a signature starts: its last "-- " line (or "--"), with no more than a signature's lines under it. -1 if none. */
function signatureStart(lines: readonly string[]): number {
  const at = lines.findLastIndex((line) => line.trimEnd() === '--');
  return at === -1 || lines.length - at - 1 > SIGNATURE_LINES || lines.slice(at + 1).every((line) => line.trim() === '') ? -1 : at;
}

/**
 * A message's text, split where the history it quotes begins, as a mail app folds it: only history that ends the
 * message (a reply written between quoted lines needs them), or that only a footer follows, which stays under it (a
 * list's, or a company's notice). In a reply written above its history, whatever follows the history stays under it. Never a forward or a message that is nothing but what it quotes, which are all there
 * is to read. The frame does the same to a message's HTML (`fold`, src/dashboard/frame-script.ts).
 */
export function splitQuoted(text: string, subject = ''): { own: string; quoted: string | null; footer: string | null } {
  const lines = text.split('\n');
  const found = historyIn(
    lines.map((line) => line.trim()),
    FORWARD_SUBJECT.test(subject),
  );
  if (!found) return { own: text, quoted: null, footer: null };
  const part = (from: number, to?: number) => lines.slice(from, to).join('\n');
  return {
    own: part(0, found.start).trimEnd(),
    quoted: part(found.start, found.end).trim(),
    footer: found.end === lines.length ? null : part(found.end).trimEnd(),
  };
}

/** A message's own text, split where its signature starts. */
export function splitSignature(text: string): { own: string; signature: string | null } {
  const lines = text.split('\n');
  const at = signatureStart(lines);
  if (at === -1) return { own: text, signature: null };
  return { own: lines.slice(0, at).join('\n').trimEnd(), signature: lines.slice(at).join('\n').trimEnd() };
}
