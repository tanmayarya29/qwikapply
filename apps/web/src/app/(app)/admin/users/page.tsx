import type { Metadata } from 'next';
import { AdminUsersView } from '@/components/app/admin/users';

export const metadata: Metadata = { title: 'Admin: users' };

export default function Page() {
  return <AdminUsersView />;
}
