import type { Metadata } from 'next';
import { ModelsView } from '@/components/app/models-view';

export const metadata: Metadata = { title: 'AI models' };

export default function Page() {
  return <ModelsView />;
}
