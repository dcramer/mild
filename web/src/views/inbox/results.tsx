'use client';
import type { AnswerLabel } from '@/components/answer.tsx';
import type { useAnswersBegun } from '@/components/drafts.tsx';
import { threadKey } from '@/lib/rows.ts';
import { type Found, Heads, Table, Th, TrGroup } from '@/system';
import type { Hands } from './hands.ts';
import type { Listed } from './listed.ts';
import { ThreadRow } from './thread-row.tsx';

const NO_LABELS: readonly AnswerLabel[] = [];

/**
 * What a search of mail found, newest first in one run: days head the inbox, and this is not it. `where`: it looked in
 * every place, so each row says which. Given `pick`, rows are selected and pressed as Inbox's are; otherwise they only open.
 */
export function Results({
  threads,
  words,
  hands,
  where = false,
  title,
  pick,
}: {
  threads: readonly Listed[];
  words: readonly Found[];
  hands: Hands;
  where?: boolean;
  title?: string;
  pick?: { labels: readonly AnswerLabel[]; selected: ReadonlySet<string>; begun: ReturnType<typeof useAnswersBegun> };
}) {
  return (
    <Table keys={pick !== undefined} dense>
      <Heads>
        {pick ? <Th phone="hide">Select</Th> : null}
        <Th>From</Th>
        <Th phone="hide">Subject</Th>
        {where ? <Th phone="hide">Where</Th> : null}
        <Th phone="hide">Received</Th>
      </Heads>
      <tbody>
        {title ? <TrGroup title={title} span={3 + (where ? 1 : 0) + (pick ? 1 : 0)} /> : null}
        {threads.map((thread) => (
          <ThreadRow
            key={threadKey(thread)}
            thread={thread}
            labels={pick?.labels ?? NO_LABELS}
            selected={pick?.selected.has(threadKey(thread)) ?? false}
            begun={thread.messageIds.some((id) => pick?.begun?.has(id))}
            hands={hands}
            found={words}
            where={where}
            still={!pick}
          />
        ))}
      </tbody>
    </Table>
  );
}
