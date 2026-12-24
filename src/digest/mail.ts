import { type Doubt, LISTED, type Layout, type Listed, type Source, inTurns, layout, lineOf, oddFirst, subjectOf } from './layout.ts';

/** One message in a digest, as its headers say. A digest never holds a message's body. */
export interface DigestEntry extends Listed {
  /** The mailbox it is in: its Gmail link opens there. */
  mailbox: string;
  /** Gmail's id. */
  id: string;
  /** A rule of the person's, or their answer about mail like it, says it belongs: it can be counted under its source rather than listed. */
  sure: boolean;
}

/** One label's mail that Mild took out of the inbox since the last digest. */
export interface Digest {
  /** Mild's own, for the link that opens it there. */
  id: number;
  label: { id: string; name: string; gmailLabel: string };
  /** The mailbox the digest is put in. */
  mailbox: string;
  since: number;
  /** When the digest was due: the day it is for. */
  until: number;
  entries: DigestEntry[];
  /** What may not belong under the label, by Gmail's id. */
  doubts: ReadonlyMap<string, Doubt>;
  /** The person's, so times read as their clock does. */
  timeZone: string;
  /** Mild's dashboard, for links back to it. */
  dashboard?: string;
}

export interface DigestMail {
  subject: string;
  /** What Gmail shows after the subject in the list. */
  preheader: string;
  html: string;
  text: string;
}

/** A day across a clock change is 25 hours. */
const ONE_DAY = 25 * 3_600_000;

/** Lines a source gets when its mail surely belongs: nothing in Gmail unfolds, and the rest is one press away. */
const SENDER_LINES = 3;
const REPOSITORY_LINES = 1;

const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`;
const INK = '#111110';
const MUTED = '#6b6a63';
const RULE = '#e7e6e1';
const MARK = '#ffe033';

const escape = (text: string) => text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

const number = (n: number) => n.toLocaleString('en-US');
const plural = (n: number, word: string) => `${number(n)} ${word}${n === 1 ? '' : 's'}`;

const gmail = (mailbox: string, fragment: string) => `https://mail.google.com/mail/u/${encodeURIComponent(mailbox)}/#${fragment}`;

/** Gmail opens a message by its id under any view; the view is where Back goes. */
const messageLink = (entry: DigestEntry) => gmail(entry.mailbox, `all/${encodeURIComponent(entry.id)}`);

const labelLink = (digest: Digest) => gmail(digest.mailbox, `label/${encodeURIComponent(digest.label.gmailLabel).replace(/%20/g, '+')}`);

/** A source's mail in this digest, as a search in Gmail, which takes a time in seconds. */
function sourceLink({ title, conversations }: Source<DigestEntry>, repository: boolean): string {
  const mail = conversations.flat();
  const times = mail.map((m) => Math.floor(m.receivedAt / 1000));
  const words = [
    `from:(${mail[0]!.from.address})`,
    ...(repository ? [`subject:"${title}"`] : []),
    `after:${Math.min(...times) - 1}`,
    `before:${Math.max(...times) + 1}`,
  ];
  return gmail(mail[0]!.mailbox, `search/${encodeURIComponent(words.join(' '))}`);
}

const sender = (entry: DigestEntry) => entry.from.name?.trim() || entry.from.address;

/** A source as the email lists it: the conversations it has a line for, and how many it does not. */
interface Shown {
  title: string;
  count: number;
  newest: DigestEntry;
  lines: DigestEntry[][];
  more: number;
  link: string;
}

/** Which conversations each source shows, at most `room` in all: every one not surely the label's, and a few of the rest. */
function fit({ senders, repositories }: Layout<DigestEntry>, room: number): { senders: Shown[]; repositories: Shown[]; left: number } {
  const wanted = (source: Source<DigestEntry>, few: number) => {
    const unsure = source.conversations.filter((c) => c.some((m) => !m.sure));
    const lines = [
      ...oddFirst(unsure, (c) => c[0]!),
      ...oddFirst(
        source.conversations.filter((c) => !unsure.includes(c)),
        (c) => c[0]!,
      ),
    ];
    const most = Math.max(few, unsure.length);
    // "1 more" takes the room the one would.
    return lines.length === most + 1 ? lines : lines.slice(0, most);
  };
  const all = [
    ...senders.map((source) => ({ source, repository: false, lines: wanted(source, SENDER_LINES) })),
    ...repositories.map((source) => ({ source, repository: true, lines: wanted(source, REPOSITORY_LINES) })),
  ];
  const kept = inTurns(
    all.map((s) => s.lines),
    room,
  );
  const shown = all.flatMap(({ source, repository, lines }) => {
    const fits = lines.filter((line) => kept.has(line));
    if (fits.length === 0) return [];
    return [
      {
        repository,
        title: source.title,
        count: source.count,
        newest: source.conversations[0]![0]!,
        lines: fits,
        more: source.conversations.length - fits.length,
        link: sourceLink(source, repository),
      },
    ];
  });
  return {
    senders: shown.filter((s) => !s.repository),
    repositories: shown.filter((s) => s.repository),
    left: all.filter(({ lines }) => !lines.some((line) => kept.has(line))).reduce((n, { source }) => n + source.count, 0),
  };
}

export function writeDigest(digest: Digest): DigestMail {
  const zone = { timeZone: digest.timeZone };
  const date = new Intl.DateTimeFormat('en-US', { ...zone, weekday: 'short', month: 'short', day: 'numeric' });
  const day = new Intl.DateTimeFormat('en-US', { ...zone, weekday: 'long', month: 'long', day: 'numeric' });
  const dates = new Intl.DateTimeFormat('en-US', { ...zone, month: 'short', day: 'numeric' });

  const laid = layout(digest.entries, (e) => digest.doubts.get(e.id));
  const doubtful = laid.doubtful.flatMap((d) => d.mail.map((m) => m.message));
  const rest = digest.entries.length - doubtful.length;
  const { senders, repositories, left } = fit(laid, LISTED - doubtful.length);

  // A window longer than a day (the first digest, or days Mild was off) names every day it holds, and each message its day.
  const oneDay = digest.until - digest.since <= ONE_DAY;
  const range = dates.formatRange(digest.since, digest.until);
  const when = oneDay ? new Intl.DateTimeFormat('en-US', { ...zone, hour: 'numeric', minute: '2-digit' }) : dates;
  // A phone would otherwise break "7:00" from its "AM".
  const timeOf = (entry: DigestEntry) => when.format(entry.receivedAt).replace(/ (AM|PM)$/, '\u00a0$1');
  const subject = `${digest.label.name} digest for ${oneDay ? date.format(digest.until) : range}: ${plural(digest.entries.length, 'message')}${
    doubtful.length > 0 ? `, ${number(doubtful.length)} to check` : ''
  }`;
  const summary = `${oneDay ? day.format(digest.until) : range} · ${number(digest.entries.length)} archived`;
  const names = [...laid.senders, ...laid.repositories].map((s) => s.title);
  const preheader =
    doubtful.length > 0
      ? `To check: ${doubtful.map(subjectOf).join(' · ')}`
      : names.length <= 3
        ? names.join(', ')
        : `${names.slice(0, 3).join(', ')} and ${plural(names.length - 3, 'other')}`;
  const doubtHeading = `${number(doubtful.length)} that may not belong here`;
  const restHeading = `The other ${number(rest)}`;
  const learns = `${digest.dashboard ? 'Or move' : 'Move'} one to your inbox here, and Mild learns from it.`;
  const inMild = digest.dashboard && `${digest.dashboard}/?digest=${digest.id}`;
  // Held to the subject's last word, so a phone never leaves the count on a line alone.
  const times = (count: number) => (count > 1 ? `\u00a0×${number(count)}` : '');

  const link = (href: string, words: string, color: string) => `<a href="${escape(href)}" style="color:${color};text-decoration:none;">${escape(words)}</a>`;
  const headed = (words: string, above: number) =>
    row(`<td style="font:700 20px/1.25 ${FONT};color:${INK};letter-spacing:-0.02em;padding:${above}px 0 0;">${escape(words)}</td>`);
  const over = (words: string, above: number) =>
    row(`<td style="font:400 14px/1.4 ${FONT};color:${MUTED};padding:${above}px 0 8px;border-bottom:1px solid ${RULE};">${escape(words)}</td>`);
  const timed = (cell: string, entry: DigestEntry, above: number, font: string) =>
    row(
      `<td style="padding:${above}px 0 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
        `<td valign="top" style="font:400 ${font} ${FONT};color:${MUTED};">${cell}</td>` +
        `<td valign="top" align="right" style="font:400 13px/20px ${FONT};color:${MUTED};padding:0 0 0 16px;white-space:nowrap;">${escape(timeOf(entry))}</td>` +
        `</tr></table></td>`,
    );
  const named = (title: string) => `<strong style="font-weight:700;color:${INK};">${escape(title)}</strong>`;
  const source = (s: Shown) =>
    timed(
      `${named(s.title)}${s.count > 1 ? `\u00a0${number(s.count)}` : ''}` +
        s.lines.map((c) => `<br>${link(messageLink(c[0]!), lineOf(c[0]!), MUTED)}${s.count > c.length ? times(c.length) : ''}`).join('') +
        (s.more > 0 ? ` <a href="${escape(s.link)}" style="color:${MUTED};white-space:nowrap;">+${number(s.more)}\u00a0more</a>` : ''),
      s.newest,
      9,
      '14px/1.45',
    );

  const html = page(subject, preheader, [
    row(`<td style="font:700 28px/1.15 ${FONT};color:${INK};letter-spacing:-0.03em;">${escape(digest.label.name)}</td>`),
    row(`<td style="font:400 15px/1.5 ${FONT};color:${MUTED};padding:4px 0 0;">${escape(summary)}</td>`),
    ...(doubtful.length > 0
      ? [
          headed(doubtHeading, 36),
          ...laid.doubtful.flatMap(({ title, mail }, i) => [
            over(title, i === 0 ? 10 : 24),
            ...mail.map(({ message, why }) =>
              timed(
                `${named(sender(message))}<br>${link(messageLink(message), subjectOf(message), INK)}${why ? `<br>${escape(why)}` : ''}`,
                message,
                12,
                '15px/1.45',
              ),
            ),
          ]),
          ...(inMild
            ? [
                row(
                  `<td style="padding:22px 0 0;"><a href="${escape(inMild)}" style="display:inline-block;background-color:${MARK};color:${INK};font:700 15px/1 ${FONT};text-decoration:none;padding:12px 16px;">Check them in Mild</a></td>`,
                ),
              ]
            : []),
          row(`<td style="font:400 14px/1.45 ${FONT};color:${MUTED};padding:10px 0 0;">${learns}</td>`),
          ...(rest > 0 ? [headed(restHeading, 48)] : []),
        ]
      : [row(`<td style="padding:16px 0 0;"></td>`)]),
    ...senders.map(source),
    ...(repositories.length > 0 ? [over('Repositories', 28), ...repositories.map(source)] : []),
    ...(left > 0
      ? [
          row(
            `<td style="font:400 14px/1.45 ${FONT};padding:16px 0 0;"><a href="${escape(labelLink(digest))}" style="color:${MUTED};">${number(left)} more in Gmail</a></td>`,
          ),
        ]
      : []),
    row(
      `<td style="font:400 13px/1.6 ${FONT};color:${MUTED};padding:40px 0 0;">` +
        [
          ...(inMild && doubtful.length === 0 ? [{ href: inMild, words: 'Open in Mild' }] : []),
          { href: labelLink(digest), words: `Open ${digest.label.name} in Gmail` },
          ...(digest.dashboard ? [{ href: `${digest.dashboard}/labels`, words: 'Change or stop this digest' }] : []),
        ]
          .map(({ href, words }) => `<a href="${escape(href)}" style="color:${MUTED};white-space:nowrap;">${escape(words)}</a>`)
          .join(' &nbsp;·&nbsp; ') +
        `</td>`,
    ),
  ]);

  const sourceText = (s: Shown) => [
    '',
    `${s.title}${s.count > 1 ? ` (${number(s.count)})` : ''}`,
    ...s.lines.flatMap((c) => [`  ${timeOf(c[0]!)}  ${lineOf(c[0]!)}${s.count > c.length ? times(c.length) : ''}`, `  ${messageLink(c[0]!)}`]),
    ...(s.more > 0 ? [`  ${number(s.more)} more: ${s.link}`] : []),
  ];
  const text = [
    digest.label.name,
    summary,
    ...(doubtful.length > 0
      ? [
          '',
          '',
          doubtHeading.toUpperCase(),
          ...laid.doubtful.flatMap(({ title, mail }) => [
            '',
            title,
            ...mail.flatMap(({ message, why }) => [
              '',
              `  ${sender(message)}: ${subjectOf(message)}`,
              ...(why ? [`  ${why}`] : []),
              `  ${messageLink(message)}`,
            ]),
          ]),
          '',
          ...(inMild ? [`Check them in Mild: ${inMild}`] : []),
          learns,
          ...(rest > 0 ? ['', '', restHeading.toUpperCase()] : []),
        ]
      : []),
    ...senders.flatMap(sourceText),
    ...(repositories.length > 0 ? ['', '', 'REPOSITORIES', ...repositories.flatMap(sourceText)] : []),
    ...(left > 0 ? ['', `${number(left)} more in Gmail: ${labelLink(digest)}`] : []),
    '',
    '',
    ...(inMild && doubtful.length === 0 ? [`Open in Mild: ${inMild}`] : []),
    `Open in Gmail: ${labelLink(digest)}`,
    ...(digest.dashboard ? [`Change or stop this digest: ${digest.dashboard}/labels`] : []),
    '',
  ].join('\n');

  return { subject, preheader, html, text };
}

const row = (cell: string) => `<tr>${cell}</tr>`;

function page(title: string, preheader: string, rows: string[]): string {
  return (
    `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${escape(title)}</title></head>` +
    `<body style="margin:0;padding:0;">` +
    // Gmail shows the first text after the subject; the spaces keep the body's own words from following it.
    `<div style="display:none;max-height:0;overflow:hidden;">${escape(preheader)}${'&#8199;&#847;'.repeat(60)}</div>` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" style="padding:28px 16px 40px;">` +
    `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:600px;">${rows.join('')}</table>` +
    `</td></tr></table></body></html>`
  );
}

/** The message as Gmail's `messages.insert` takes it: RFC 2822, both parts in base64. */
export function toRfc822(mail: DigestMail, head: { from: string; to: string; date: number; messageId: string }): string {
  // Not a base64 character, so no line of either part can end it.
  const boundary = 'sift-digest-part';
  return [
    `From: Mild <${head.from}>`,
    `To: ${head.to}`,
    `Subject: ${encodedWord(mail.subject)}`,
    `Date: ${new Date(head.date).toUTCString()}`,
    `Message-ID: ${head.messageId}`,
    'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    '',
    `--${boundary}`,
    'Content-Type: text/plain; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(mail.text),
    `--${boundary}`,
    'Content-Type: text/html; charset=UTF-8',
    'Content-Transfer-Encoding: base64',
    '',
    base64Lines(mail.html),
    `--${boundary}--`,
    '',
  ].join('\r\n');
}

function base64(text: string): string {
  const bytes = new TextEncoder().encode(text);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(binary);
}

const base64Lines = (text: string) => base64(text).replace(/.{76}/g, '$&\r\n');

/** A subject holds whatever the mail's subjects held, so it is always encoded (RFC 2047). */
const encodedWord = (text: string) => `=?UTF-8?B?${base64(text)}?=`;
