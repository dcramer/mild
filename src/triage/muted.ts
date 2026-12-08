import type { Decision, MessageFacts } from './types.ts';

/**
 * A reply in a conversation the person muted skips the inbox, as Gmail's Mute does, unless it is sent to them alone or
 * names them (To or Cc) where nothing before it in the conversation did. `addressedBefore`: an earlier message named them.
 * Null when it comes to the inbox, and the cascade decides it like any mail.
 */
export function mutedDecision(facts: MessageFacts, addressedBefore: boolean): Decision | null {
  const addressed = facts.known?.addressed ?? 'neither';
  if (addressed === 'to' && facts.to.length === 1 && facts.cc.length === 0) return null;
  if (addressed !== 'neither' && !addressedBefore) return null;
  return { disposition: 'archive', subscription: 'preserve', stage: 'muted', reason: 'You muted this conversation.' };
}
