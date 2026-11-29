import { LEAVE_IN_INBOX } from './types.ts';

/**
 * How far a sender (or a whole domain) is trusted. Only the owner's own rule says so: `trusted` is a rule
 * that keeps their mail, `unwanted` and `blocked` rules that hide it. `known` and `new` are everyone the
 * owner has not ruled on. Having written to someone makes them known, not trusted: it makes wanting their
 * mail more likely and proves nothing, and never having written says nothing at all.
 */
export type Standing = 'trusted' | 'known' | 'new' | 'unwanted' | 'blocked';

/** The standings the owner gives, each a rule of their own. */
export const GIVEN = ['trusted', 'unwanted', 'blocked'] as const satisfies readonly Standing[];
export type Given = (typeof GIVEN)[number];

const GIVES = { keep: 'trusted', archive: 'unwanted', spam: 'blocked' } as const satisfies Record<string, Given>;

/**
 * The standing a rule for exactly one sender or domain gives them: only one that says what happens to their mail and
 * nothing more (its own action, or Leave in inbox). A label, even one that archives, says what the mail is; a
 * condition, an exception or an extra (`more`) says more than how the owner regards them.
 */
export function givenBy(rule: { labelId?: string | null; disposition?: string | null; more: boolean }): Given | null {
  if (rule.more || (rule.labelId && rule.labelId !== LEAVE_IN_INBOX)) return null;
  const does = rule.disposition ?? (rule.labelId === LEAVE_IN_INBOX ? 'keep' : null);
  return does !== null && does in GIVES ? GIVES[does as keyof typeof GIVES] : null;
}

/** Messages before an unruled sender counts as known. */
const KNOWN_AFTER = 5;

interface StandingInput {
  /** Whether the owner has written to them. Null if that is not known. */
  userHasWritten: boolean | null;
  /** The standing the owner's own rule for exactly this sender or domain gives them (`givenBy`). */
  given: Given | null;
  messages: number;
  /** Share of their mail that got their commonest label, 0 to 1. Null with too little mail to say. */
  consistency: number | null;
}

/** A rule the owner made speaks first; after that it is only a matter of how much is known. */
export function standingOf(input: StandingInput): { standing: Standing; why: string } {
  if (input.given === 'blocked') return { standing: 'blocked', why: 'a rule marks their mail as spam' };
  if (input.given === 'unwanted') return { standing: 'unwanted', why: 'a rule archives their mail' };
  if (input.given === 'trusted') return { standing: 'trusted', why: 'a rule keeps their mail' };
  if (input.userHasWritten === true) return { standing: 'known', why: 'you have written to them' };
  if (input.messages >= KNOWN_AFTER && input.consistency !== null && input.consistency >= 0.8)
    return { standing: 'known', why: 'their mail is consistently one kind' };
  if (input.messages >= KNOWN_AFTER) return { standing: 'known', why: 'they send more than one kind of mail' };
  return { standing: 'new', why: input.messages <= 1 ? 'first message from them' : 'only a few messages so far' };
}

const SHARED = new Set([
  'gmail.com',
  'googlemail.com',
  'outlook.com',
  'hotmail.com',
  'live.com',
  'msn.com',
  'yahoo.com',
  'ymail.com',
  'icloud.com',
  'me.com',
  'mac.com',
  'aol.com',
  'proton.me',
  'protonmail.com',
  'pm.me',
  'fastmail.com',
  'hey.com',
  'gmx.com',
  'gmx.net',
  'mail.com',
  'zoho.com',
  'yandex.com',
  'qq.com',
  '163.com',
]);

/** A domain anyone can get an address at. Its senders have nothing in common, so it has no standing of its own. */
export const isSharedDomain = (domain: string) => SHARED.has(domain.toLowerCase());
