import type { Metadata } from 'next';
import { ListPage } from '@/system';
import { InboxLoading } from '@/views/inbox/index.tsx';
import { FolderView } from '@/views/inbox/folder.tsx';

export const metadata: Metadata = { title: 'Archive' };

export default function Archive() {
  return (
    <ListPage title="Archive">
      <FolderView folder="archived" loading={<InboxLoading />} />
    </ListPage>
  );
}
