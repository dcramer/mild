'use client';
import { History, historyCount } from '@/components/message-history.tsx';
import { SeenFacts } from '@/components/message-parts.tsx';
import { SenderFacts, senderHref } from '@/components/sender.tsx';
import type { MessageDetail, SuggestionDetail } from '@/lib/api/endpoints.ts';
import type { Loaded } from '@/lib/api/query.ts';
import { count } from '@/lib/format.ts';
import type { MessageRef } from '@/lib/open-messages.ts';
import { reveal } from '@/lib/reveal.ts';
import type { RuleStart } from '@/lib/rule-start.ts';
import { Ago, Avatar, Disclosure, Heads, Section, Table, Td, TextLink, Th, Tr } from '@/system';
import { useState } from 'react';
import { RuleDialog } from '@/components/rule-dialog.tsx';
import { Verdict } from '@/components/bits.tsx';
import { SenderLink } from '@/components/sender.tsx';
import { useManage, useWhoPage } from '@/lib/api/reads.ts';
import { Standing } from '../sender/standing.tsx';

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
      <Section title="Sender" action={<TextLink href={senderHref(reveal(detail.fromAddress))}>All their mail</TextLink>}>
        <SenderFacts profile={detail.sender} />
      </Section>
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

/** MOCK: beside a conversation in Inbox, the sender: where they stand, what they send, and their other mail. */
export function InboxSide({ detail, onPick }: { detail: MessageDetail; onPick: (message: Pick<MessageRef, 'accountId' | 'messageId'>) => void }) {
  const address = reveal(detail.fromAddress);
  const who = { address };
  const { data, reload } = useWhoPage(who);
  const manage = useManage();
  const [starting, setStarting] = useState<RuleStart | null>(null);
  const seen = new Set<string>();
  const others = (data?.decisions ?? [])
    .filter((r) => r.messageId !== detail.messageId && !seen.has(r.messageId) && seen.add(r.messageId))
    .toSorted((a, b) => b.receivedAt - a.receivedAt)
    .slice(0, 6);
  const name = reveal(detail.fromName);
  return (
    <>
      <div className="flex items-center gap-3">
        <Avatar name={name ?? address} />
        <div className="flex min-w-0 flex-col">
          <SenderLink address={address} name={name}>
            <span className="font-medium">{name ?? address}</span>
          </SenderLink>
          {name ? (
            <span className="truncate text-muted-foreground">
              <SenderLink address={address} />
            </span>
          ) : null}
        </div>
      </div>
      {data ? <Standing who={who} title={name} profile={data.profile} labels={manage.data?.labels ?? []} reload={reload} onStart={setStarting} /> : null}
      <SenderFacts profile={data?.profile ?? detail.sender} />
      {others.length > 0 ? (
        <Section title="Their other mail" meta={count(data?.decisions.length ?? 0)} action={<TextLink href={senderHref(address)}>All</TextLink>}>
          <Table>
            <tbody>
              {others.map((m) => (
                <Tr key={m.id} onOpen={() => onPick(m)}>
                  <Td className="w-full max-w-0">
                    <span className="block truncate">{reveal(m.subject) || '(no subject)'}</span>
                    <span className="block truncate text-muted-foreground">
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
      ) : null}
      <Disclosure summary="What Mild saw">
        <SeenFacts detail={detail} onRule={setStarting} />
      </Disclosure>
      {starting ? <RuleDialog labels={manage.data?.labels ?? []} start={starting} onClose={() => setStarting(null)} onAdded={reload} /> : null}
    </>
  );
}
