import { describe, expect, it } from 'vitest';
import { type Party, replyingTo } from '../web/src/lib/addresses.ts';

const me = { address: 'me@example.com' };
const ada = { address: 'ada@example.org', name: 'Ada Lovelace' };
const grace = { address: 'grace@example.net', name: 'Grace Hopper' };
const lin = { address: 'lin@example.com' };
const isOwn = (p: Party) => p.address.toLowerCase() === me.address;

const reply = (message: { sender: Party; to: Party[]; cc?: Party[]; replyTo?: Party[] }, all: boolean) => {
  const { to, cc } = replyingTo({ replyTo: [], cc: [], ...message }, isOwn, all);
  return { to: to.map((p) => p.address), cc: cc.map((p) => p.address) };
};

describe('a reply, as Gmail addresses one', () => {
  it('goes to the sender; to all, also to whom else it was To and Cc, each on its line, never to the person', () => {
    const m = { sender: ada, to: [{ address: 'Me@Example.com' }, grace], cc: [lin, ada] };
    expect(reply(m, false)).toEqual({ to: [ada.address], cc: [] });
    expect(reply(m, true)).toEqual({ to: [ada.address, grace.address], cc: [lin.address] });
  });

  it('goes to Reply-To in the sender’s place', () => {
    expect(reply({ sender: ada, to: [me], replyTo: [{ address: 'team@example.org' }] }, false)).toEqual({ to: ['team@example.org'], cc: [] });
  });

  it('to the person’s own mail goes to whom it went, To and Cc as they were, not back to them', () => {
    const m = { sender: me, to: [ada, grace, me], cc: [lin] };
    expect(reply(m, false)).toEqual({ to: [ada.address, grace.address], cc: [] });
    expect(reply(m, true)).toEqual({ to: [ada.address, grace.address], cc: [lin.address] });
  });
});
