/** What a digest is laid out by: one message's sender, subject and time. */
export interface Listed {
  from: { name?: string; address: string };
  subject: string;
  receivedAt: number;
}

/**
 * Why a message may not belong under the digest's label. From the record, about its sender: the person `kept` their last
 * in the inbox or said it was something else (`moved`), or this is the `first` of theirs Mild gave the label. Otherwise
 * the model's word, which `why` says.
 */
export interface Doubt {
  because?: 'kept' | 'moved' | 'first';
  /** The label the person gave the sender's last, by name, for `moved`. */
  label?: string;
  why: string;
}

/** Mail from one place, a repository or a sender, newest first. */
export interface Source<T> {
  title: string;
  count: number;
  /** Mail with the same subject, replies too, is one conversation. */
  conversations: T[][];
}

/** A digest's mail in the order it is read, the same in the email and in Mild. */
export interface Layout<T> {
  doubtful: { title: string; mail: { message: T; why: string }[] }[];
  senders: Source<T>[];
  /** Mail about a repository, by the `[owner/name]` its subject starts with, the busiest first. Its sender is whoever wrote, or one address for them all. */
  repositories: Source<T>[];
}

const REPLY = /^(?:\s*(?:re|fwd?)\s*:)+\s*/i;
const REPOSITORY = /^\[([\w.-]+\/[\w.-]+)\]\s*/;

export const subjectOf = (mail: Pick<Listed, 'subject'>) => mail.subject.trim() || '(no subject)';
const repositoryOf = (mail: Listed) => REPOSITORY.exec(mail.subject.replace(REPLY, ''))?.[1];
/** What a line under its source says: the subject without its "Re:" and the repository the source already names. */
export const lineOf = (mail: Pick<Listed, 'subject'>) => mail.subject.replace(REPLY, '').replace(REPOSITORY, '').trim() || '(no subject)';

function groups<T>(items: readonly T[], key: (item: T) => string): T[][] {
  const found = new Map<string, T[]>();
  for (const item of items) {
    const group = found.get(key(item));
    if (group) group.push(item);
    else found.set(key(item), [item]);
  }
  return [...found.values()];
}

/** Why, as the heading over the mail it is true of. The strongest first: what the person said, then what is only new. */
function headingOf({ because, label }: Doubt): { order: number; title: string } {
  if (because === 'kept') return { order: 0, title: 'You kept their last one in your inbox' };
  if (because === 'moved') return { order: 1, title: label ? `You said their last one was ${label}` : 'You said their last one was something else' };
  if (because === 'first') return { order: 3, title: 'First time Mild filed them here' };
  return { order: 2, title: 'Not a clear fit' };
}

function sourceOf<T extends Listed>(mail: T[]): Source<T> {
  const names = new Set(mail.map((m) => m.from.name?.trim() || m.from.address));
  // An address that writes under many names (a tracker, under whoever commented) is none of them.
  const title = repositoryOf(mail[0]!) ?? (names.size === 1 ? [...names][0]! : mail[0]!.from.address);
  return { title, count: mail.length, conversations: groups(mail, (m) => lineOf(m).toLowerCase()) };
}

export function layout<T extends Listed>(mail: readonly T[], doubtOf: (message: T) => Doubt | undefined): Layout<T> {
  const newest = mail.toSorted((a, b) => b.receivedAt - a.receivedAt);
  const doubted = newest.flatMap((message) => {
    const doubt = doubtOf(message);
    return doubt ? [{ message, why: doubt.why, ...headingOf(doubt) }] : [];
  });
  const rest = newest.filter((m) => !doubtOf(m));
  const address = (m: T) => m.from.address.toLowerCase();
  return {
    doubtful: groups(
      doubted.toSorted((a, b) => a.order - b.order),
      (d) => d.title,
    ).map((same) => ({ title: same[0]!.title, mail: same.map(({ message, why }) => ({ message, why })) })),
    senders: groups(
      rest.filter((m) => !repositoryOf(m)),
      address,
    ).map(sourceOf),
    // By address too: anyone can write a repository's name in a subject, and must not be folded in with it.
    repositories: groups(
      rest.filter((m) => repositoryOf(m)),
      (m) => `${address(m)} ${repositoryOf(m)!.toLowerCase()}`,
    )
      .map(sourceOf)
      .toSorted((a, b) => b.count - a.count),
  };
}

/** A subject without its numbers, so a build's hundred runs are one kind of mail. */
const kindOf = (mail: Listed) =>
  lineOf(mail)
    .toLowerCase()
    .replace(/\S*\d\S*/g, '#');

/** `mail` with each kind of subject's first before a second of any, so what differs is not lost behind what repeats. */
export function oddFirst<T>(mail: readonly T[], of: (item: T) => Listed): T[] {
  const seen = new Set<string>();
  const [first, more]: [T[], T[]] = [[], []];
  for (const item of mail) {
    const kind = kindOf(of(item));
    (seen.has(kind) ? more : first).push(item);
    seen.add(kind);
  }
  return [...first, ...more];
}

/** The most lines a digest's email holds, and mail the model is shown: Gmail cuts a longer message off. */
export const LISTED = 150;

/**
 * At most `room` of what `sources` would show, taking turns, so the busiest is cut and never the one line of a source that
 * seldom writes.
 */
export function inTurns<T>(sources: readonly (readonly T[])[], room: number): Set<T> {
  return new Set(
    sources
      .flatMap((items) => items.map((item, turn) => ({ item, turn })))
      .toSorted((a, b) => a.turn - b.turn)
      .slice(0, Math.max(0, room))
      .map(({ item }) => item),
  );
}

/** The newest of each conversation, at most `LISTED`, newest first: what stands for `mail` where there is no room for all of it. */
export function newestOfEach<T extends Listed>(mail: readonly T[]): T[] {
  const { senders, repositories } = layout(mail, () => undefined);
  const newest = [...senders, ...repositories].map((s) =>
    oddFirst(
      s.conversations.map((c) => c[0]!),
      (m) => m,
    ),
  );
  return [...inTurns(newest, LISTED)].toSorted((a, b) => b.receivedAt - a.receivedAt);
}
