/** Someone mail is from or to. */
export interface Party {
  address: string;
  name?: string;
}

/** A recipient as the composer holds one: an address, or (`wrong`) what was typed that is not one, until it is put right. */
export interface Recipient extends Party {
  wrong?: true;
}

/** What `buildMessage` (src/actions/send.ts) will send to: plain ASCII, a dot-atom and a domain of labels. The server checks again. */
const ADDRESS = /^[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[A-Za-z0-9-]+(\.[A-Za-z0-9-]+)+$/;

/** Whether it is an address as it stands, with nothing left to type. */
export const isAddress = (typed: string) => party(typed.trim()) !== null;

/** The words of `text` as Mild's own matching reads them (`wordsOf`, src/store/search.ts): lowercased, accents taken off. */
export const wordsIn = (text: string): string[] =>
  text
    .normalize('NFKD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}]+/gu) ?? [];

/** Whether each word typed starts a word of their name or address, as the server finds them (`startsEach`). */
export function isWho(who: Party, typed: string): boolean {
  const theirs = wordsIn(`${who.name ?? ''} ${who.address}`);
  return wordsIn(typed).every((word) => theirs.some((their) => their.startsWith(word)));
}

/** Split on commas outside quotes and angle brackets, as a To header is. */
function entries(typed: string): string[] {
  const parts: string[] = [];
  let current = '';
  let quoted = false;
  let angle = false;
  for (const char of typed) {
    if (char === '"') quoted = !quoted;
    else if (!quoted && char === '<') angle = true;
    else if (!quoted && char === '>') angle = false;
    if (char === ',' && !quoted && !angle) {
      parts.push(current);
      current = '';
    } else current += char;
  }
  parts.push(current);
  return parts.map((part) => part.trim());
}

/** One entry: `ada@example.com`, or `Ada Lovelace <ada@example.com>`; null when it is not an address. */
function party(entry: string): Party | null {
  const bracketed = /^(.*)<([^<>]+)>$/.exec(entry);
  const address = (bracketed?.[2] ?? entry).trim();
  if (!ADDRESS.test(address)) return null;
  const name = bracketed?.[1]?.trim().replace(/^"(.*)"$/, '$1');
  return name ? { address, name } : { address };
}

/**
 * Addresses typed as text, separated by commas. `typing`: the reader is still in the field, so the last entry, which they
 * may not have finished, is not wrong yet. `wrong` is each entry that is not an address, as typed.
 */
export function readAddresses(typed: string, typing = false): { parties: Party[]; wrong: string[] } {
  const all = entries(typed);
  const parties: Party[] = [];
  const wrong: string[] = [];
  all.forEach((entry, index) => {
    if (entry === '') return;
    const read = party(entry);
    if (read) parties.push(read);
    else if (!(typing && index === all.length - 1)) wrong.push(entry);
  });
  return { parties, wrong };
}

/** Every entry typed, an address or not, in order. */
export const readRecipients = (text: string): Recipient[] =>
  entries(text).flatMap((entry) => (entry === '' ? [] : [party(entry) ?? { address: entry, wrong: true as const }]));

/** The same address, whatever its case. */
export const sameAddress = (a: Party, b: Party) => a.address.toLowerCase() === b.address.toLowerCase();

/** What is wrong with addresses typed, in a sentence, or null. */
export function wrongAddresses(wrong: readonly string[]): string | null {
  if (wrong.length === 0) return null;
  const quoted = wrong.map((entry) => `“${entry}”`);
  return wrong.length === 1 ? `${quoted[0]} is not an address.` : `${quoted.slice(0, -1).join(', ')} and ${quoted.at(-1)} are not addresses.`;
}

/** A party as it is typed back into a field. */
export const typed = ({ address, name }: Party) => (name ? `${name.includes(',') ? `"${name}"` : name} <${address}>` : address);

/**
 * Whom a reply goes to, as Gmail addresses one: the sender, or their Reply-To; to all, also whom else it was To and Cc,
 * each on the line it was on. Mail the person sent (`isOwn`) is answered as if sent again, to whom it went.
 */
export function replyingTo(
  message: { sender: Party; replyTo: readonly Party[]; to: readonly Party[]; cc: readonly Party[] },
  isOwn: (p: Party) => boolean,
  all: boolean,
): { to: Party[]; cc: Party[] } {
  const theirs = isOwn(message.sender) ? message.to : message.replyTo.length > 0 ? message.replyTo : [message.sender];
  const seen = new Set<string>();
  const once = (p: Party) => {
    const key = p.address.toLowerCase();
    if (isOwn(p) || seen.has(key)) return false;
    seen.add(key);
    return true;
  };
  return { to: [...theirs, ...(all ? message.to : [])].filter(once), cc: all ? message.cc.filter(once) : [] };
}
