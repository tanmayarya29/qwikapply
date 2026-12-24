import type { Metadata } from 'next';
import { AdminAiView } from '@/components/app/admin/ai-routing';

export const metadata: Metadata = { title: 'Admin: AI routing' };

export default function Page() {
  return <AdminAiView />;
}
