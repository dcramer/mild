'use client';
import { useContext } from 'react';
import { DraftList } from '@/components/drafts.tsx';
import { InboxOff } from '@/components/inbox-switch.tsx';
import { useManage } from '@/lib/api/reads.ts';
import { Mailbox } from '@/lib/narrowed.ts';

/** Drafts: mail begun and not sent. Writing mail is offered only with Inbox on. */
export function DraftsView() {
  const manage = useManage();
  const mailbox = useContext(Mailbox);
  if (manage.data && !manage.data.mail) return <InboxOff />;
  return <DraftList mailbox={mailbox} />;
}
