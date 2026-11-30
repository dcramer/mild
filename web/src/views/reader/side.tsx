'use client';
import type { ReactNode } from 'react';
import { History, historyCount } from '@/components/message-history.tsx';
import { SeenFacts } from '@/components/message-parts.tsx';
import { Verdict } from '@/components/bits.tsx';
import { SenderAddress, SenderFacts, SenderTitle, senderHref } from '@/components/sender.tsx';
import { Standing } from '@/components/standing.tsx';
import type { MailConversation, MessageDetail, SenderPage, SenderProfile, SuggestionDetail } from '@/lib/api/endpoints.ts';
import type { Loaded } from '@/lib/api/query.ts';
import { useManage, useWhoPage } from '@/lib/api/reads.ts';
import { count } from '@/lib/format.ts';
import type { MessageRef } from '@/lib/open-messages.ts';
import { reveal } from '@/lib/reveal.ts';
import type { RuleStart } from '@/lib/rule-start.ts';
import { Ago, Disclosure, Heads, Loading, Section, Table, Td, TextLink, Th, Tr } from '@/system';

/** Beside a message opened from anywhere but Inbox: what Mild saw, the sender, what else of theirs waits, and the history. */
export function MessageSide({
  detail,
  waiting,
  onRule,
  onPick,
  onUndone,
}: {
  detail: MessageDetail;
  /** The sender's mail waiting on an answer, this message among it. */
  waiting: Loaded<SuggestionDetail>;
  onRule: (start: RuleStart) => void;
  onPick: (message: Pick<MessageRef, 'accountId' | 'messageId'>) => void;
  onUndone: () => void;
}) {
  const others = (waiting.data?.messages ?? []).filter((m) => m.accountId !== detail.accountId || m.messageId !== detail.messageId);
  return (
    <>
      <SeenFacts detail={detail} onRule={onRule} />
      <SenderSection address={reveal(detail.fromAddress)} name={reveal(detail.fromName)} known={detail.sender} onRule={onRule} />
      {others.length > 0 ? (
        <Section title="Also waiting" meta={count(others.length)}>
          <div className="max-h-56 overflow-y-auto">
            <Table>
              <Heads>
                <Th>Message</Th>
                <Th num>Received</Th>
              </Heads>
              <tbody>
                {others.map((m) => (
                  <Tr key={`${m.accountId}/${m.messageId}`} onOpen={() => onPick(m)}>
                    <Td className="w-full max-w-0 truncate">{reveal(m.subject) || '(no subject)'}</Td>
                    <Td num quiet>
                      <Ago at={m.receivedAt} />
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          </div>
        </Section>
      ) : null}
      {/* After "Also waiting" has loaded, which would otherwise push it down from under the pointer. */}
      {historyCount(detail) > 0 && !waiting.loading ? (
        <Disclosure summary={`History · ${historyCount(detail)}`}>
          <History detail={detail} onUndone={onUndone} />
        </Disclosure>
      ) : null}
    </>
  );
}

/** How many of the sender's other messages are listed beside a conversation; the rest are on their page. */
const OTHER_MAIL = 5;

/**
 * Who a message is from, under their name: where they stand, with the presses that change it, and what Mild knows of
 * them. `known` is what came with the message, drawn until their page has loaded, so nothing waits on it.
 */
function SenderSection({
  address,
  name,
  known,
  onRule,
  children,
}: {
  address: string;
  name: string | null;
  known: SenderProfile | null;
  onRule: (start: RuleStart) => void;
  children?: (page: SenderPage) => ReactNode;
}) {
  const who = { address };
  const page = useWhoPage(who);
  const manage = useManage();
  // Where they stand changes on their page; the facts drawn first stay, so nothing under them moves as it comes.
  const profile = page.data?.profile ?? known;
  return (
    <>
      <Section title={<SenderTitle address={address} name={name} />} action={<TextLink href={senderHref(address)}>All their mail</TextLink>}>
        {name ? <SenderAddress address={address} /> : null}
        <div className="flex flex-col gap-5 pt-1">
          {profile ? (
            <>
              <Standing who={who} title={name} profile={profile} labels={manage.data?.labels ?? []} reload={page.reload} onStart={onRule} rules={false} />
              <SenderFacts profile={known ?? profile} />
            </>
          ) : (
            <Loading rows={4} />
          )}
        </div>
      </Section>
      {page.data && children ? children(page.data) : null}
    </>
  );
}

/**
 * Beside a conversation in Inbox: who it is from (the newest message's sender that is not the person's own), folded,
 * what Mild saw in the newest message, and their other mail. Their other mail comes with their page, after the rest,
 * so it is last: nothing beside the conversation moves as it comes.
 */
export function InboxSide({
  detail,
  conversation,
  onRule,
  onPick,
}: {
  detail: MessageDetail;
  conversation: MailConversation;
  onRule: (start: RuleStart) => void;
  onPick: (message: Pick<MessageRef, 'accountId' | 'messageId'>) => void;
}) {
  const manage = useManage();
  const own = new Set(manage.data?.accounts.flatMap((a) => [a.email, ...a.aliases]) ?? [conversation.accountId]);
  const newest = conversation.messages.at(-1);
  const from = conversation.messages.findLast((m) => !own.has(reveal(m.fromAddress))) ?? newest;
  if (!from) return null;
  const isNewest = from === newest;
  const inThread = new Set(conversation.messages.map((m) => m.messageId));
  return (
    <SenderSection address={reveal(from.fromAddress)} name={reveal(from.fromName)} known={isNewest ? detail.sender : null} onRule={onRule}>
      {(page) => (
        <>
          {isNewest ? (
            <Disclosure summary="What Mild saw">
              <SeenFacts detail={detail} onRule={onRule} />
            </Disclosure>
          ) : null}
          <OtherMail page={page} leaveOut={inThread} onPick={onPick} />
        </>
      )}
    </SenderSection>
  );
}

/** A sender's newest mail but what is open beside it, a message to a row, each with what Mild did with it. */
function OtherMail({
  page,
  leaveOut,
  onPick,
}: {
  page: SenderPage;
  leaveOut: ReadonlySet<string>;
  onPick: (message: Pick<MessageRef, 'accountId' | 'messageId'>) => void;
}) {
  const seen = new Set<string>();
  const others = page.decisions
    .filter((r) => !leaveOut.has(r.messageId) && !seen.has(r.messageId) && seen.add(r.messageId))
    .toSorted((a, b) => b.receivedAt - a.receivedAt);
  if (others.length === 0) return null;
  return (
    <Section title="Their other mail" meta={count(others.length)}>
      <Table>
        <Heads>
          <Th>Message</Th>
          <Th num>Received</Th>
        </Heads>
        <tbody>
          {others.slice(0, OTHER_MAIL).map((m) => (
            <Tr key={`${m.accountId}/${m.messageId}`} onOpen={() => onPick(m)}>
              <Td className="w-full max-w-0">
                <span className="block truncate">{reveal(m.subject) || '(no subject)'}</span>
                <span className="block truncate">
                  <Verdict labelId={m.labelId} labelName={m.labelName} disposition={m.disposition} />
                </span>
              </Td>
              <Td num quiet className="align-top">
                <Ago at={m.receivedAt} />
              </Td>
            </Tr>
          ))}
        </tbody>
      </Table>
    </Section>
  );
}
