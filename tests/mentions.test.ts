import { describe, expect, it } from 'vitest';
import { addedTo, mentionAt, named } from '../web/src/lib/mentions.ts';

describe('someone named in a draft’s text', () => {
  it('is @ or + at the start of a word and the start of a name, up to the cursor', () => {
    expect(mentionAt('Thanks +Gra', 11)).toEqual({ at: 7, sign: '+', words: 'Gra' });
    expect(mentionAt('@ada', 4)).toEqual({ at: 0, sign: '@', words: 'ada' });
    expect(mentionAt('Thanks +Grace and', 12)).toEqual({ at: 7, sign: '+', words: 'Grac' });
  });

  it('is not an address typed out, a number, a sign alone or anything after a space', () => {
    expect(mentionAt('ada@example', 11)).toBeNull();
    expect(mentionAt('+1', 2)).toBeNull();
    expect(mentionAt('Thanks +', 8)).toBeNull();
    expect(mentionAt('+Grace Hop', 10)).toBeNull();
  });

  it('becomes their name after the sign, with a space unless one follows, and the cursor after it', () => {
    const ada = { address: 'ada@example.org', name: 'Ada Lovelace' };
    expect(named('Thanks +Ad', { at: 7, sign: '+', words: 'Ad' }, ada)).toEqual({ text: 'Thanks +Ada Lovelace ', cursor: 21 });
    expect(named('@ad for this', { at: 0, sign: '@', words: 'ad' }, ada)).toEqual({ text: '@Ada Lovelace for this', cursor: 13 });
    expect(named('@ad', { at: 0, sign: '@', words: 'ad' }, { address: 'ada@example.org' }).text).toBe('@ada@example.org ');
  });

  it('goes on To, unless they are on To, Cc or Bcc already', () => {
    const grace = { address: 'grace@example.net', name: 'Grace Hopper' };
    const ada = { address: 'ada@example.org' };
    expect(addedTo({ to: [ada], cc: [], bcc: [] }, grace)).toEqual([ada, grace]);
    expect(addedTo({ to: [], cc: [{ address: 'Grace@Example.net' }], bcc: [] }, grace)).toBeNull();
    expect(addedTo({ to: [], cc: [], bcc: [grace] }, grace)).toBeNull();
    expect(addedTo({ to: [grace], cc: [], bcc: [] }, grace)).toBeNull();
  });
});
