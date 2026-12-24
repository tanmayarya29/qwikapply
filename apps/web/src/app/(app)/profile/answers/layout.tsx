import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Saved answers' };

export default function ProfileAnswersLayout({ children }: { children: React.ReactNode }) {
  return children;
}
