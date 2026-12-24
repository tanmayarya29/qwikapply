'use client';
import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { ErrorState, Skeleton } from '@/components/ui/card';
import { useMe } from '@/lib/queries';

/** Only admins see the children. Everyone else is sent back home. */
export function AdminGuard({ children }: { children: React.ReactNode }) {
  const me = useMe();
  const router = useRouter();
  const isAdmin = me.data?.role === 'admin';

  useEffect(() => {
    if (me.data && !isAdmin) router.replace('/');
  }, [me.data, isAdmin, router]);

  if (me.isError) return <ErrorState onRetry={() => me.refetch()} />;
  if (!isAdmin) {
    return (
      <div className="space-y-3" aria-busy="true">
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-32 w-full" />
      </div>
    );
  }
  return <>{children}</>;
}
