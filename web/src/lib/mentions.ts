import { type Party, type Recipient, sameAddress } from './addresses.ts';

/** Someone being named in a draft's text, as Gmail's are: @ or + at the start of a word, then the start of a name. */
export interface Mention {
  /** Where the sign is. */
  at: number;
  sign: '@' | '+';
  /** What is typed after the sign, up to the cursor. */
  words: string;
}

/**
 * The name being typed before `cursor`, or null. It starts with a letter, so "+1" is not one, and is one word, so the
 * suggestions close at a space; an address typed out (`ada@example.org`) has no space before its @.
 */
export function mentionAt(text: string, cursor: number): Mention | null {
  const found = /(?:^|\s)([@+])(\p{L}[^\s@+]{0,63})$/u.exec(text.slice(0, cursor));
  if (!found) return null;
  const words = found[2] ?? '';
  return { at: cursor - words.length - 1, sign: found[1] === '+' ? '+' : '@', words };
}

/** The text with the mention typed so far made `who`'s name after its sign, and a space; and where the cursor goes after it. */
export function named(text: string, mention: Mention, who: Party): { text: string; cursor: number } {
  const end = mention.at + 1 + mention.words.length;
  const after = text.slice(end);
  const name = `${mention.sign}${who.name ?? who.address}`;
  const spaced = /^\s/.test(after) ? name : `${name} `;
  return { text: text.slice(0, mention.at) + spaced + after, cursor: mention.at + spaced.length };
}

/** To with `who` added at its end, as Gmail adds someone named in the text; null when they are on To, Cc or Bcc already. */
export function addedTo(lines: { to: readonly Recipient[]; cc: readonly Recipient[]; bcc: readonly Recipient[] }, who: Party): Recipient[] | null {
  if ([...lines.to, ...lines.cc, ...lines.bcc].some((r) => sameAddress(r, who))) return null;
  return [...lines.to, who.name ? { address: who.address, name: who.name } : { address: who.address }];
}
