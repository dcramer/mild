/**
 * The rows selected after a check is pressed, as Gmail takes it: with Shift (`range`), every row from the check pressed
 * before (`from`) to this one takes this one's new state, so a second Shift-press on a selected run lets it go.
 * Without Shift, or once `from` is no longer listed, only this row changes.
 */
export function pressCheck(
  was: ReadonlySet<string>,
  { order, from, key, on, range }: { order: readonly string[]; from: string | null; key: string; on: boolean; range: boolean },
): Set<string> {
  const start = range && from !== null ? order.indexOf(from) : -1;
  const end = order.indexOf(key);
  const keys = start === -1 || end === -1 ? [key] : order.slice(Math.min(start, end), Math.max(start, end) + 1);
  const next = new Set(was);
  for (const k of keys) {
    if (on) next.add(k);
    else next.delete(k);
  }
  return next;
}
