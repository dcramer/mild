'use client';
import type { MessageDetail } from '@/lib/api/endpoints.ts';
import { useManage } from '@/lib/api/reads.ts';
import { addressesOf, repliesAll } from '@/lib/answering.ts';
import type { Writing } from '@/lib/compose.ts';
import { reveal } from '@/lib/reveal.ts';
import { Arrived, Failure, Loading } from '@/system';
import { InlineComposer } from '@/views/composer/index.tsx';
import type { Archiving } from '@/views/composer/presses.ts';
import { useConversationMessage } from './conversation.ts';

export type Answer = Exclude<Writing, { kind: 'new' }>;

/** The reply box, at the foot of the conversation, on the message it answers, which it names when that is not the newest. */
export function Answering({ what, newest, archiving, onClose }: { what: Answer; newest: MessageDetail; archiving?: Archiving; onClose: () => void }) {
  const { detail, error } = useConversationMessage(what.messageId, newest);
  if (!detail) return error ? <Failure>{error}</Failure> : <Loading rows={3} />;
  const who = reveal(detail.fromName) ?? reveal(detail.fromAddress);
  const about =
    detail.messageId === newest.messageId ? undefined : (
      <>
        {what.kind === 'forward' ? `Forwarding ${who}’s message, ` : `Replying to ${who}, `}
        <Arrived at={detail.receivedAt} />
      </>
    );
  return <InlineComposer what={what} message={detail} about={about} {...(archiving ? { archiving } : {})} onClose={onClose} />;
}

/** Whether `message` has anyone to reply to all of; false until it and its mailbox have loaded. */
export function useRepliesAll(message: MessageDetail | null | undefined) {
  const manage = useManage({ mailbox: '' });
  const account = manage.data?.accounts.find((a) => a.id === message?.accountId);
  return message != null && account !== undefined && repliesAll(message, addressesOf(account));
}
