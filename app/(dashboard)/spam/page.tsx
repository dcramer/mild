import type { Metadata } from 'next';
import { ListPage } from '@/system';
import { InboxLoading } from '@/views/inbox/index.tsx';
import { FolderView } from '@/views/inbox/folder.tsx';

export const metadata: Metadata = { title: 'Spam' };

export default function Spam() {
  return (
    <ListPage title="Spam">
      <FolderView folder="spam" loading={<InboxLoading />} />
    </ListPage>
  );
}
