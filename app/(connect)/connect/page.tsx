import type { Metadata } from 'next';
import { Connect } from '@/views/connect.tsx';

export const metadata: Metadata = { title: 'Connect an agent' };

export default function Page() {
  return <Connect />;
}
