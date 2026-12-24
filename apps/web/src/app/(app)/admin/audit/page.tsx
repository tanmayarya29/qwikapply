import type { Metadata } from 'next';
import { AdminAuditView } from '@/components/app/admin/audit';

export const metadata: Metadata = { title: 'Admin: audit log' };

export default function Page() {
  return <AdminAuditView />;
}
