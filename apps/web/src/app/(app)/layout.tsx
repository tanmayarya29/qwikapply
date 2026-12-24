import type { Metadata } from 'next';
import { Shell } from '@/components/app/shell';

export const metadata: Metadata = { robots: { index: false } };

export default function AppLayout({ children }: { children: React.ReactNode }) {
  return <Shell>{children}</Shell>;
}
