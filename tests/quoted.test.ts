import { describe, expect, it } from 'vitest';
import { splitQuoted, splitSignature } from '../web/src/lib/quoted.ts';

describe('the history a reply quotes, in its text', () => {
  it('is folded where it ends the message, from the line that says who wrote it', () => {
    expect(splitQuoted('See you then.\n\nOn Mon, Nov 2, 2026 at 9:14 AM Me <me@example.org> wrote:\n\n> Lunch?\n> Thursday?\n')).toEqual({
      own: 'See you then.',
      quoted: 'On Mon, Nov 2, 2026 at 9:14 AM Me <me@example.org> wrote:\n\n> Lunch?\n> Thursday?',
      footer: null,
    });
    // Gmail wraps a long line that says who wrote it.
    expect(splitQuoted('Yes.\n\nOn Mon, Nov 2, 2026 at 9:14 AM Someone With A Long Name <me@example.org>\nwrote:\n> Lunch?').own).toBe('Yes.');
    expect(splitQuoted('Yes.\n> Lunch?').quoted).toBe('> Lunch?');
  });

  it('is folded from Outlook’s head of the message it answers, which is not quoted', () => {
    const outlook =
      'Works for me.\n\n________________________________\nFrom: Ada Lovelace <ada@example.org>\nSent: Monday, November 2, 2026 9:14 AM\nSubject: Offsite\n\nShall we meet at the lake?';
    expect(splitQuoted(outlook).own).toBe('Works for me.');
    expect(splitQuoted('Works for me.\n\n-----Original Message-----\nFrom: Ada\nShall we?').own).toBe('Works for me.');
    expect(splitQuoted('Works for me.\n\nFrom: Ada Lovelace <ada@example.org>\nDate: Monday\nShall we?').own).toBe('Works for me.');
  });

  it('is folded where only a mailing list’s footer follows it, which stays under it', () => {
    const footer = '-- \nYou received this message because you are subscribed to the group.\nTo unsubscribe, email list+unsubscribe@example.org.';
    expect(
      splitQuoted(`Stay tuned!\n\nOn Fri, 04 Dec 2026 22:50:29 +0800, Ada <ada@example.org> wrote:\n> Seeing this error now\n>\n> > It failed.\n\n${footer}\n`),
    ).toEqual({
      own: 'Stay tuned!',
      quoted: 'On Fri, 04 Dec 2026 22:50:29 +0800, Ada <ada@example.org> wrote:\n> Seeing this error now\n>\n> > It failed.',
      footer,
    });
    // The signature of the message it answers, quoted unmarked under Outlook's head, is history, not a footer.
    expect(splitQuoted('Works for me.\n\n-----Original Message-----\nFrom: Ada\nShall we?\n--\nAda').footer).toBeNull();
  });

  it('stays open where it is all there is to read: a forward, a reply between quoted lines, or nothing but a quote', () => {
    const forward = 'FYI\n\n---------- Forwarded message ---------\nFrom: Ada <ada@example.org>\nDate: Monday\n\nShall we?';
    const between = 'On Mon, Ada wrote:\n> Lunch?\nYes.\n> Thursday?\nNoon.';
    for (const text of [forward, between, '> Lunch?\n> Thursday?', 'No history here.'])
      expect(splitQuoted(text), text).toEqual({ own: text, quoted: null, footer: null });
  });
});

describe('a signature, in a message’s own text', () => {
  it('starts at its last "-- " line, as Gmail and every mail program writes one', () => {
    expect(splitSignature('See you then.\n\n-- \nAda Lovelace\nAnalyst')).toEqual({ own: 'See you then.', signature: '-- \nAda Lovelace\nAnalyst' });
    expect(splitSignature('See you then.\n--\nAda').signature).toBe('--\nAda');
  });

  it('is not found under a "--" line with nothing after it, or with more after it than a signature runs to', () => {
    const long = `Notes:\n--\n${Array.from({ length: 13 }, (_, i) => `Point ${i}`).join('\n')}`;
    for (const text of ['See you then.\n-- \n', long, 'No signature here.']) expect(splitSignature(text), text).toEqual({ own: text, signature: null });
  });
});
