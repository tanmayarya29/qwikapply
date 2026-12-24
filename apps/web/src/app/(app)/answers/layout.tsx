import type { Metadata } from 'next';

export const metadata: Metadata = { title: 'Answers only you can give' };

export default function AnswersLayout({ children }: { children: React.ReactNode }) {
  return children;
}
