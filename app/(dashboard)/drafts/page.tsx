import type { Metadata } from 'next';
import { ListPage } from '@/system';
import { DraftsView } from '@/views/drafts.tsx';

export const metadata: Metadata = { title: 'Drafts' };

export default function Drafts() {
  return (
    <ListPage title="Drafts">
      <DraftsView />
    </ListPage>
  );
}
