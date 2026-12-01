import type { ContentFacts } from '../triage/facts.ts';
import { parseAddress } from '../triage/features.ts';
import { htmlFacts } from '../triage/html.ts';

/** The shape of a Gmail message payload that body extraction needs. */
interface BodyPart {
  partId?: string | null;
  mimeType?: string | null;
  filename?: string | null;
  headers?: { name?: string | null; value?: string | null }[] | null;
  body?: { data?: string | null; attachmentId?: string | null; size?: number | null } | null;
  parts?: BodyPart[] | null;
}

/**
 * A file a message carries, as Mild keeps it to list it and to forward it. `gmailId` is what Gmail gives its bytes by.
 * `cid`: its Content-ID, where the message's HTML draws it as a picture Mild keeps to draw (`picturesOf`), and does not list.
 */
export interface Attachment {
  part: string;
  name: string;
  type: string;
  size: number;
  gmailId: string;
  cid?: string;
}

/** Long enough to judge what a message is; short enough to keep a classification cheap. */
export const MAX_BODY_CHARS = 4000;
/**
 * What Inbox keeps of a message's text, which it shows whole: far past any letter a person writes, while bounding what one
 * row holds and what a pass's batch of 50 holds in memory. HTML is kept as it comes, as for waiting mail.
 */
const MAX_MAIL_CHARS = 200_000;

const decode = (data: string) => Buffer.from(data, 'base64url').toString('utf8');

function find(part: BodyPart, mimeType: string): string | null {
  if (part.mimeType === mimeType && part.body?.data) return decode(part.body.data);
  for (const child of part.parts ?? []) {
    const found = find(child, mimeType);
    if (found !== null) return found;
  }
  return null;
}

function htmlToText(html: string): string {
  return html
    .replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h[1-6])>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'");
}

const BLOCK = /^(?:div|p|tr|li|ul|ol|table|blockquote|h[1-6])$/i;
const ENTITY: Record<string, string> = { nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };

/**
 * A Gmail signature, which Gmail keeps as HTML, as the lines it reads as: a block starts a line, an empty one (`<div><br></div>`)
 * is a blank line, and images, a logo most often, are left out.
 */
export function signatureText(html: string): string {
  const lines: string[] = [];
  let line = '';
  const end = (always: boolean) => {
    if (always || line.trim() !== '') lines.push(line.replace(/\s+/g, ' ').trim());
    line = '';
  };
  for (const [, tag, name = '', text = ''] of html.replace(/<(style|script|head)\b[\s\S]*?<\/\1>/gi, '').matchAll(/(<\/?([a-z][a-z0-9]*)\b[^>]*>)|([^<]+)/gi)) {
    if (tag === undefined) line += text.replace(/&(#x?[0-9a-f]+|[a-z]+);/gi, (whole, code: string) => entity(code) ?? whole);
    else if (name.toLowerCase() === 'br') end(true);
    else if (BLOCK.test(name)) end(false);
  }
  end(false);
  const first = lines.findIndex((l) => l !== '');
  const last = lines.findLastIndex((l) => l !== '');
  return first === -1 ? '' : lines.slice(first, last + 1).join('\n');
}

function entity(code: string): string | undefined {
  if (!code.startsWith('#')) return ENTITY[code.toLowerCase()];
  const point = code[1]?.toLowerCase() === 'x' ? Number.parseInt(code.slice(2), 16) : Number(code.slice(1));
  return Number.isInteger(point) && point > 0 && point <= 0x10ffff ? String.fromCodePoint(point) : undefined;
}

/** The readable text of a message: the plain part if there is one, otherwise the HTML with markup removed. Truncated. */
export function extractText(payload: BodyPart | null | undefined): string {
  return shortened(readable(payload));
}

/** All of a message's readable text: its plain part, or else its HTML's text. */
function readable(payload: BodyPart | null | undefined): string {
  if (!payload) return '';
  const plain = find(payload, 'text/plain');
  const html = plain === null ? find(payload, 'text/html') : null;
  const text = plain ?? (html === null ? '' : htmlToText(html));
  return text
    .replace(/\r/g, '')
    .replace(/[ \t ​-‍﻿]+/g, ' ')
    .replace(/ ?\n ?/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

const cut = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}\n[truncated]` : text);
const shortened = (text: string) => cut(text, MAX_BODY_CHARS);

const header = (part: BodyPart, name: string) => part.headers?.find((h) => h.name?.toLowerCase() === name)?.value ?? '';

/** A part's Content-ID, without its angle brackets. */
const contentId = (part: BodyPart) =>
  header(part, 'content-id')
    .trim()
    .replace(/^<(.*)>$/, '$1');

/** The Content-IDs the HTML draws (`src="cid:…"`), lowercased. */
const drawnIn = (html: string | null) => new Set([...(html ?? '').matchAll(/\bcid:([^"'\s>)]+)/gi)].map(([, id]) => id!.toLowerCase()));

/** Pictures a message's HTML draws that Mild keeps with its text to draw them (`mail_bodies.pictures`). */
const PICTURE_TYPES = /^image\/(png|jpeg|gif|webp|bmp|avif)$/i;
/** Larger, a picture is a photo pasted into the letter, listed as a file to download rather than kept. */
const MOST_PICTURE = 1_000_000;
/** All of one message's pictures: past this they are listed as files. */
const MOST_PICTURES = 5_000_000;

/**
 * The parts the message's HTML draws that Mild keeps to draw, by their Content-IDs, in the order they are in it, while
 * they fit. One that does not fit, or is not a picture a browser shows, is listed as a file instead.
 */
function picturesOf(payload: BodyPart, drawn: ReadonlySet<string>): Map<BodyPart, string> {
  const pictures = new Map<BodyPart, string>();
  let total = 0;
  const walk = (part: BodyPart) => {
    const id = contentId(part);
    const size = part.body?.size ?? 0;
    if (
      id !== '' &&
      drawn.has(id.toLowerCase()) &&
      part.body?.attachmentId &&
      PICTURE_TYPES.test(part.mimeType ?? '') &&
      size <= MOST_PICTURE &&
      total + size <= MOST_PICTURES
    ) {
      pictures.set(part, id);
      total += size;
    }
    for (const child of part.parts ?? []) walk(child);
  };
  walk(payload);
  return pictures;
}

/**
 * Whether a part is a file the message lists: one with a name that its HTML does not draw. Its Content-Disposition says
 * nothing Mild goes by: Apple Mail sends a photo `inline` that no HTML draws, which Gmail lists as a file.
 */
const listedFile = (part: BodyPart, pictures: ReadonlyMap<BodyPart, string>) => Boolean(part.filename) && !pictures.has(part);

function hasAttachment(part: BodyPart, pictures: ReadonlyMap<BodyPart, string>): boolean {
  return listedFile(part, pictures) || (part.parts ?? []).some((child) => hasAttachment(child, pictures));
}

/** Its files and the pictures its HTML draws, in the order they are in it. One Gmail gives no id for cannot be fetched, and is left out. */
function attachmentsOf(part: BodyPart, pictures: ReadonlyMap<BodyPart, string>): Attachment[] {
  const id = part.body?.attachmentId;
  const cid = pictures.get(part);
  const own: Attachment[] =
    (listedFile(part, pictures) || cid !== undefined) && id
      ? [
          {
            part: part.partId ?? '',
            name: part.filename || cid!,
            type: part.mimeType || 'application/octet-stream',
            size: part.body?.size ?? 0,
            gmailId: id,
            ...(cid === undefined ? {} : { cid }),
          },
        ]
      : [];
  return [...own, ...(part.parts ?? []).flatMap((child) => attachmentsOf(child, pictures))];
}

/** What Mild takes from a whole message: its readable text, its HTML part, and facts about the rest. */
export interface MessageContent {
  text: string;
  /** More of the text than `text` holds, up to `MAX_MAIL_CHARS`, for Inbox; absent when `text` is all of it. */
  whole?: string;
  /** The HTML part as the message carries it, uncleaned. Null when it has none. */
  html: string | null;
  /** Absent for content Mild kept before it kept these. */
  attachments?: Attachment[];
  facts: ContentFacts;
}

export function readContent(payload: BodyPart | null | undefined): MessageContent {
  const html = payload ? find(payload, 'text/html') : null;
  const sender = payload ? parseAddress(header(payload, 'from')) : null;
  const whole = readable(payload);
  const pictures = payload ? picturesOf(payload, drawnIn(html)) : new Map<BodyPart, string>();
  return {
    text: shortened(whole),
    ...(whole.length > MAX_BODY_CHARS ? { whole: cut(whole, MAX_MAIL_CHARS) } : {}),
    html,
    attachments: payload ? attachmentsOf(payload, pictures) : [],
    facts: {
      hasAttachments: payload ? hasAttachment(payload, pictures) : false,
      words: whole === '' ? 0 : whole.split(/\s+/).length,
      ...(html !== null && sender ? htmlFacts(html, sender.domain) : {}),
    },
  };
}

/** A message's content from all of its text that Inbox holds, as `readContent` gives it. */
export function heldContent(whole: string, html: string | null, facts: ContentFacts): MessageContent {
  return { text: shortened(whole), ...(whole.length > MAX_BODY_CHARS ? { whole } : {}), html, facts };
}
