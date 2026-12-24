import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Government jobs' };

export default function GovJobsLayout({ children }: { children: React.ReactNode }) {
  return children;
}
