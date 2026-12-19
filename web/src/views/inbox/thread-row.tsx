'use client';
import { ArchiveIcon, BanIcon, CircleHelpIcon, PaperclipIcon, ShieldAlertIcon, TagIcon } from 'lucide-react';
import { memo, useMemo, useState } from 'react';
import { type AnswerLabel, useListAnswer } from '@/components/answer.tsx';
import { useLabelEnding } from '@/components/label-ending.tsx';
import { WhoWrote } from '@/components/mail.tsx';
import { messageStart } from '@/lib/rule-start.ts';
import { messageKey } from '@/lib/rows.ts';
import { reveal } from '@/lib/reveal.ts';
import { readMessageAhead } from '@/lib/api/reads.ts';
import { Arrived, Button, DraftWord, type Found, Hint, Marked, RowCheck, RowPresses, Swipe, type SwipePress, Td, Tooltip, Tr } from '@/system';
import type { Hands } from './hands.ts';
import { Label, LabelSheetFor, targetOf } from './label.tsx';
import { type Listed, newest } from './listed.ts';

/** Its newest message read ahead of a press that opens it, which then waits on nothing. */
const ahead = (t: Listed) => readMessageAhead(t.accountId, newest(t).messageId, true);

const NONE: readonly Found[] = [];

/** Where a conversation a search of all mail found is. */
const PLACE = { inbox: 'Inbox', archived: 'Archived', sent: 'Sent', spam: 'Spam' } as const;

/** One of its messages has files, as Gmail marks a conversation. */
const Files = ({ thread }: { thread: Listed }) => (thread.files ? <Hint icon={PaperclipIcon} says="Has attachments" /> : null);

/** Mild looked at the newest message and could not say which label it is. */
const unplaced = (t: Listed) => t.thinks?.disposition === 'review' && t.thinks.labelId === null;

/**
 * One conversation, on one line as Gmail lists it: who wrote and how many messages, the subject and the start of the
 * newest, and when, marked where Mild could not place it; pointed at, its label, Archive, Spam and Block take the time's
 * place. Unread is bold and bright, read is plain and dimmer. On a phone it reads as a mail app's: who and when, the subject, then a line of
 * the text, with no label. `still`, in Archive, Sent or Spam, it only opens: what Inbox's presses do is for mail in the inbox.
 *
 * With `found`, a search found it: the subject is over the part of its text the search found, so the row says why it is
 * there, the words marked in both and in who wrote; `where` says which place it is in too.
 */
export const ThreadRow = memo(function ThreadRow({
  thread,
  labels,
  selected,
  begun,
  hands,
  found,
  where = false,
  still = false,
}: {
  thread: Listed;
  /** The words a search found it by. */
  found?: readonly Found[];
  where?: boolean;
  labels: readonly AnswerLabel[];
  selected: boolean;
  /** A reply or forward of one of its messages is begun. */
  begun: boolean;
  hands: Hands;
  still?: boolean;
}) {
  const { press, block } = hands;
  const words = found ?? NONE;
  const subject = reveal(thread.subject) || '(no subject)';
  const text = thread.excerpt ?? thread.preview;
  const said = text ? <Marked text={reveal(text)} words={words} /> : null;
  const { who } = thread;
  const many = thread.messageIds.length > 1 ? <span className="font-normal text-muted-foreground tabular-nums">{thread.messageIds.length}</span> : null;
  const drafted = begun ? (
    <>
      , <DraftWord />
    </>
  ) : null;
  const sender = (
    <>
      <span className="truncate">
        <WhoWrote writers={who} found={words} />
        {drafted}
      </span>
      {many}
    </>
  );
  const ink = thread.unread ? 'font-bold text-foreground' : 'text-supporting';
  // Swiped right it is labelled, from a sheet of every label; swiped left, archived. Neither acts on its sender.
  const [labelling, setLabelling] = useState(false);
  const listAnswer = useListAnswer(labels);
  const { ending, dialogs } = useLabelEnding(labels, () => messageStart(reveal(thread.from), thread.thinks?.labelId ?? null), {
    onLabelCreated: (label) => void listAnswer(targetOf(thread), label.id, label),
  });
  const start = useMemo<SwipePress>(() => ({ label: 'Label', icon: <TagIcon />, onPress: () => setLabelling(true) }), []);
  const end = useMemo<SwipePress>(
    () => ({ label: 'Archive', icon: <ArchiveIcon />, onPress: () => press([thread], 'archive'), leaves: true }),
    [thread, press],
  );
  const lines = (
    <span className="flex flex-col leading-snug">
      <span className="flex items-baseline gap-3">
        <span className={`flex min-w-0 flex-1 items-baseline gap-1.5 ${thread.unread ? 'name leading-snug' : 'text-supporting'}`}>{sender}</span>
        <span className={`shrink-0 text-sm tabular-nums ${thread.unread ? 'font-semibold text-foreground' : 'text-muted-foreground'}`}>
          {where && thread.place !== 'inbox' ? <span className="mr-2 font-normal text-muted-foreground">{PLACE[thread.place]}</span> : null}
          <Arrived at={thread.newestAt} />
        </span>
      </span>
      <span className={`truncate ${ink}`}>
        <Marked text={subject} words={words} />
      </span>
      <span className="flex items-baseline gap-3 text-muted-foreground">
        <span className={found ? 'line-clamp-2 min-w-0 flex-1' : 'min-w-0 flex-1 truncate'}>{said}</span>
        <Files thread={thread} />
        {!still && unplaced(thread) ? <Hint icon={CircleHelpIcon} says="Unlabelled" tone="look" /> : null}
      </span>
    </span>
  );
  const when = (
    <span className={thread.unread ? 'font-semibold text-foreground' : undefined}>
      <Arrived at={thread.newestAt} />
    </span>
  );
  return (
    <Tr
      mail={thread.unread ? 'unread' : 'read'}
      selected={selected}
      onOpen={() => hands.open(thread)}
      {...(still ? {} : { onHold: () => hands.hold(thread) })}
      onPointerEnter={() => ahead(thread)}
      onFocusCapture={() => ahead(thread)}
      holds={thread.messageIds.map((messageId) => messageKey({ accountId: thread.accountId, messageId }))}
    >
      {still ? null : <RowCheck checked={selected} onChange={(on, range) => hands.select(thread, on, range)} label={`Select ${subject}`} />}
      <Td className="max-w-0 phone:py-2 md:w-[18%] md:min-w-40">
        <span className={`flex min-w-0 items-baseline gap-1.5 phone:hidden ${ink}`}>{sender}</span>
        {/* On a phone, a mail app's three lines set close: who and when, the subject, the start of the text. */}
        <div className="md:hidden">
          {still ? (
            lines
          ) : (
            <Swipe start={start} end={end}>
              {lines}
            </Swipe>
          )}
          {labelling ? <LabelSheetFor thread={thread} labels={labels} ending={ending} onClose={() => setLabelling(false)} /> : null}
        </div>
      </Td>
      <Td phone="hide" className="max-w-0 md:w-full">
        <span className="flex min-w-0 items-center gap-2">
          {found ? (
            <span className="min-w-0 py-1">
              <span className={`block truncate text-base ${ink}`}>
                <Marked text={subject} words={words} />
              </span>
              <span className="block truncate text-supporting">{said}</span>
            </span>
          ) : (
            <span className="min-w-0 truncate">
              <span className={ink}>{subject}</span>
              {said ? <span className="text-muted-foreground"> — {said}</span> : null}
            </span>
          )}
          <Files thread={thread} />
        </span>
      </Td>
      {where ? (
        <Td phone="hide" quiet>
          {PLACE[thread.place]}
        </Td>
      ) : null}
      {still ? (
        <Td phone="hide" num>
          {when}
        </Td>
      ) : (
        <RowPresses
          lead={<Label thread={thread} labels={labels} ending={ending} />}
          mark={unplaced(thread) ? <Hint icon={CircleHelpIcon} says="Unlabelled" tone="look" /> : null}
          presses={
            <>
              <Tooltip says="Archive">
                <Button variant="bare" size="tray" aria-label="Archive" onClick={() => press([thread], 'archive')}>
                  <ArchiveIcon aria-hidden />
                </Button>
              </Tooltip>
              <Tooltip says="Spam">
                <Button variant="bare" size="tray" aria-label="Spam" onClick={() => press([thread], 'spam')}>
                  <ShieldAlertIcon aria-hidden />
                </Button>
              </Tooltip>
              <Tooltip says="Block sender">
                <Button variant="bare" size="tray" aria-label="Block sender" onClick={() => block([thread])}>
                  <BanIcon aria-hidden />
                </Button>
              </Tooltip>
            </>
          }
        >
          {when}
        </RowPresses>
      )}
      {dialogs}
    </Tr>
  );
});
