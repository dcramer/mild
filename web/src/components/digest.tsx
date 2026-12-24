'use client';
import { type ReactNode, useState } from 'react';
import { useHidden } from '@/components/action.ts';
import { type Answerable, type AnswerLabel, useAnswer } from '@/components/answer.tsx';
import { useLabelEnding } from '@/components/label-ending.tsx';
import { PeopleCell, SenderCell, SourceCell } from '@/components/sender.tsx';
import type { MessageDetail } from '@/lib/api/endpoints.ts';
import { useManage } from '@/lib/api/reads.ts';
import { count } from '@/lib/format.ts';
import { type MessageRef, useOpenMessages } from '@/lib/open-messages.ts';
import { reveal } from '@/lib/reveal.ts';
import { messageKey } from '@/lib/rows.ts';
import { messageStart } from '@/lib/rule-start.ts';
import { outcomeName } from '@/lib/words.ts';
import { AnswerPicker, Arrived, Empty, Heads, OnPhone, RowActions, Section, Sub, Table, Td, Th, Tr, TrGroup, usePhone } from '@/system';

type Digest = NonNullable<MessageDetail['digest']>;
type Doubted = Digest['doubtful'][number]['mail'][number];
type Source = Digest['senders'][number];
type Listed = Source['conversations'][number][number];

const REPLY = /^(?:\s*(?:re|fwd?)\s*:)+\s*/i;
const subjectOf = (m: Listed) => reveal(m.subject) || '(no subject)';
/** Under its source: without the "Re:" its conversation shares, or the repository the source names. */
const lineOf = (m: Listed, repository: string | null) => {
  const subject = reveal(m.subject).replace(REPLY, '');
  const under =
    repository !== null && subject.toLowerCase().startsWith(`[${repository.toLowerCase()}]`) ? subject.slice(repository.length + 2).trim() : subject;
  return under || '(no subject)';
};

/**
 * One of Mild's digests, drawn in place of the message Mild wrote and in the same order: what may not belong under the
 * label, by why, each answered where it is; then the rest by who or which repository it came from, a line each, opening
 * in place. Read from the record, so what was answered for or put back since has moved.
 */
export function DigestBody({ digest }: { digest: Digest }) {
  const openMessages = useOpenMessages();
  const hidden = useHidden();
  const labels = useManage().data?.labels ?? [];
  const doubtful = digest.doubtful
    .map(({ title, mail }) => ({ title, mail: mail.filter((m) => !hidden.has(messageKey(m))) }))
    .filter(({ mail }) => mail.length > 0);
  const doubted = doubtful.flatMap((d) => d.mail);
  const rest = [...digest.senders, ...digest.repositories].reduce((n, s) => n + s.count, 0);
  // In the order drawn, so J and K in the reader go through them as they are listed.
  const listed: Listed[] = [...doubted, ...[...digest.senders, ...digest.repositories].flatMap((s) => s.conversations.flat())];
  const refs: MessageRef[] = listed.map(({ accountId, messageId, subject }) => ({ accountId, messageId, subject }));
  const open = (m: Listed) => openMessages(refs, listed.indexOf(m));

  if (listed.length === 0) return <Empty>Everything it listed has since been answered or put back in the inbox.</Empty>;
  const sources = (all: readonly Source[], repository: boolean) =>
    all.map((s) => <SourceRows key={messageKey(s.conversations[0][0])} source={s} repository={repository} onOpen={open} />);
  return (
    <div className="flex min-w-0 flex-col gap-10">
      {doubted.length > 0 ? (
        <Section title={`${count(doubted.length)} that may not belong here`}>
          <Table>
            <Heads>
              <Th>Message</Th>
              <Th>What it is</Th>
            </Heads>
            {doubtful.map(({ title, mail }) => (
              <tbody key={title}>
                <TrGroup title={title} span={2} />
                {mail.map((m) => (
                  <DoubtRow key={messageKey(m)} message={m} labelId={digest.labelId} labels={labels} others={doubted} onOpen={() => open(m)} />
                ))}
              </tbody>
            ))}
          </Table>
        </Section>
      ) : null}
      {rest > 0 ? (
        <Section
          title={doubted.length > 0 ? `The other ${count(rest)}` : `Archived as ${digest.labelName}`}
          meta={doubted.length > 0 ? undefined : count(rest)}
        >
          <Table dense>
            <Heads>
              <Th>From</Th>
              <Th>Latest</Th>
              <Th num>Received</Th>
            </Heads>
            {digest.senders.length > 0 ? <tbody>{sources(digest.senders, false)}</tbody> : null}
            {digest.repositories.length > 0 ? (
              <tbody>
                <TrGroup title="Repositories" span={3} />
                {sources(digest.repositories, true)}
              </tbody>
            ) : null}
          </Table>
        </Section>
      ) : null}
    </div>
  );
}

/** Mail that may not belong: who, what and how it starts, enough to say what it is without opening it. */
function DoubtRow({
  message,
  labelId,
  labels,
  others,
  onOpen,
}: {
  message: Doubted;
  labelId: string;
  labels: readonly AnswerLabel[];
  /** All the doubtful, for the same answer to the sender's others. */
  others: readonly Doubted[];
  onOpen: () => void;
}) {
  const phone = usePhone();
  const answerable = (m: Doubted): Answerable => ({
    accountId: m.accountId,
    sender: reveal(m.from.address),
    subject: reveal(m.subject),
    messageId: m.messageId,
    decisionId: m.decisionId,
    labelId,
  });
  const target = answerable(message);
  const { answer, choices } = useAnswer(labels, () => others.map(answerable));
  const { ending, dialogs } = useLabelEnding(labels, () => messageStart(target.sender, labelId), {
    onLabelCreated: (label) => answer(target, label.id, label),
  });
  const picker = (
    <AnswerPicker
      label="What this message is"
      value={labelId}
      groups={choices(target, 1, [])}
      empty={outcomeName('review')}
      onSubmit={(id) => answer(target, id)}
      ending={ending}
    />
  );
  return (
    <Tr onOpen={onOpen} holds={[messageKey(message)]}>
      <SenderCell
        address={target.sender}
        name={message.from.name ? reveal(message.from.name) : null}
        line
        wide
        aside={
          <span className="shrink-0 text-sm text-muted-foreground tabular-nums">
            <Arrived at={message.receivedAt} />
          </span>
        }
      >
        <span className="mt-0.5 block text-pretty">{subjectOf(message)}</span>
        {reveal(message.why) ? <Sub className="whitespace-normal">{reveal(message.why)}</Sub> : null}
        {message.preview ? <Sub className="line-clamp-2 whitespace-normal">{reveal(message.preview)}</Sub> : null}
        {phone ? <OnPhone>{picker}</OnPhone> : null}
      </SenderCell>
      {phone ? null : <RowActions>{picker}</RowActions>}
      {dialogs}
    </Tr>
  );
}

/** A source on a line: its name, how many, and its newest. One with more than a conversation opens to them under it. */
function SourceRows({ source, repository, onOpen }: { source: Source; repository: boolean; onOpen: (m: Listed) => void }) {
  const [shown, setShown] = useState(false);
  const { conversations } = source;
  const newest = conversations[0][0];
  const title = reveal(source.title);
  const named = repository ? title : null;
  const folds = conversations.length > 1;
  const cells = (m: Listed, times: number, quiet: boolean): ReactNode => (
    <>
      <Td phone="hide" quiet={quiet} className="max-w-0 md:w-full">
        <span className="flex min-w-0 gap-1.5">
          <span className="truncate">{lineOf(m, named)}</span>
          {times > 1 ? <span className="shrink-0 text-muted-foreground tabular-nums">×{count(times)}</span> : null}
        </span>
      </Td>
      <Td phone="hide" num quiet>
        <Arrived at={m.receivedAt} />
      </Td>
    </>
  );
  const under = (m: Listed, times: number) => (
    <OnPhone>
      <span className="flex w-full min-w-0 gap-1.5 pl-5">
        <span className="truncate">{lineOf(m, named)}</span>
        {times > 1 ? <span className="shrink-0 tabular-nums">×{count(times)}</span> : null}
      </span>
    </OnPhone>
  );
  const at = (m: Listed) => (
    <span className="shrink-0 text-sm text-muted-foreground tabular-nums md:hidden">
      <Arrived at={m.receivedAt} />
    </span>
  );
  return (
    <>
      <Tr onOpen={() => (folds ? setShown(!shown) : onOpen(newest))} holds={folds ? [] : conversations[0].map(messageKey)}>
        <SourceCell
          title={title}
          address={repository ? null : reveal(newest.from.address)}
          by={source.by ? reveal(source.by) : null}
          messages={source.count}
          open={folds ? shown : null}
          aside={at(newest)}
        >
          {shown ? null : under(newest, 1)}
        </SourceCell>
        {shown ? (
          <>
            <Td phone="hide" />
            <Td phone="hide" />
          </>
        ) : (
          cells(newest, 1, true)
        )}
      </Tr>
      {shown
        ? conversations.map((c) => (
            <Tr key={messageKey(c[0])} onOpen={() => onOpen(c[0])} holds={c.map(messageKey)}>
              <PeopleCell people={c.map((m) => ({ address: reveal(m.from.address), name: m.from.name ? reveal(m.from.name) : null }))} aside={at(c[0])}>
                {under(c[0], c.length)}
              </PeopleCell>
              {cells(c[0], c.length, false)}
            </Tr>
          ))
        : null}
    </>
  );
}
