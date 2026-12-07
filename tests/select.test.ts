import { describe, expect, it } from 'vitest';
import { pressCheck } from '../web/src/lib/select.ts';

const order = ['a', 'b', 'c', 'd', 'e'];

describe('pressCheck', () => {
  it('changes only the row pressed without Shift', () => {
    expect([...pressCheck(new Set(['a']), { order, from: 'a', key: 'd', on: true, range: false })]).toEqual(['a', 'd']);
  });

  it('selects the run from the check pressed before, either way up', () => {
    expect([...pressCheck(new Set(['b']), { order, from: 'b', key: 'd', on: true, range: true })].toSorted()).toEqual(['b', 'c', 'd']);
    expect([...pressCheck(new Set(['d']), { order, from: 'd', key: 'a', on: true, range: true })].toSorted()).toEqual(['a', 'b', 'c', 'd']);
  });

  it('lets the run go when the row pressed is let go', () => {
    expect([...pressCheck(new Set(order), { order, from: 'b', key: 'd', on: false, range: true })]).toEqual(['a', 'e']);
  });

  it('changes only the row pressed when the check before is no longer listed', () => {
    expect([...pressCheck(new Set(), { order, from: 'gone', key: 'c', on: true, range: true })]).toEqual(['c']);
    expect([...pressCheck(new Set(), { order, from: null, key: 'c', on: true, range: true })]).toEqual(['c']);
  });
});
