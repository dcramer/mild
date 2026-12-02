import type { Metadata } from 'next';
import { ListPage } from '@/system';
import { InboxLoading } from '@/views/inbox/index.tsx';
import { FolderView } from '@/views/inbox/folder.tsx';

export const metadata: Metadata = { title: 'Sent' };

export default function Sent() {
  return (
    <ListPage title="Sent">
      <FolderView folder="sent" loading={<InboxLoading />} />
    </ListPage>
  );
}
