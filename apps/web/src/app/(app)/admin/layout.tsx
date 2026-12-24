import { AdminGuard } from '@/components/app/admin/admin-guard';
import { AdminNav } from '@/components/app/admin/admin-nav';

export default function AdminLayout({ children }: { children: React.ReactNode }) {
  return (
    <AdminGuard>
      <AdminNav />
      {children}
    </AdminGuard>
  );
}
