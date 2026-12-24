'use client';
import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ScrollText } from 'lucide-react';
import { api } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { fmtDate, TableWrap, td, th } from './common';

const LIMIT = 25;

const ACTIONS: Record<string, string> = {
  'auth.register': 'Signed up',
  'auth.login.success': 'Signed in',
  'auth.login.failure': 'Failed sign-in',
  'auth.password_reset_requested': 'Asked for a password link',
  'auth.password_reset': 'Chose a new password',
  'ai_key.set': 'Saved an AI key',
  'ai_key.delete': 'Removed an AI key',
  'account.export': 'Exported data',
  'account.delete': 'Deleted account',
  'billing.plan_changed': 'Plan changed',
  'billing.checkout_started': 'Started checkout',
  'admin.llm_routing_changed': 'AI routing changed',
  'admin.companies_changed': 'Changed the company list',
  'admin.job_sync_started': 'Started a job search for everyone',
  'admin.easy_apply_switch': 'Easy Apply switch changed',
  'admin.user_role_changed': 'Role changed',
  'admin.user_suspended': 'Account suspended',
  'admin.user_unsuspended': 'Account restored',
  'auth.terms_accepted': 'Accepted terms',
  'auth.password_set_by_admin': 'Password set by an admin',
  'autopilot.controls_changed': 'Changed automation controls',
  'extension.consent': 'Linked the extension',
  'extension.auto_apply_on': 'Turned on auto-apply in the extension',
  'extension.auto_apply_off': 'Turned off auto-apply in the extension',
  'system.retention_run': 'Old data cleaned up',
};
const actionLabel = (a: string) => ACTIONS[a] ?? a.replace(/[._]/g, ' ');

/** Pages are kept as a stack of "before" cursors so Previous works without refetching everything. */
export function AdminAuditView() {
  const [cursors, setCursors] = useState<(string | undefined)[]>([undefined]);
  const page = cursors.length;
  const before = cursors[cursors.length - 1];
  const q = useQuery({
    queryKey: ['admin', 'audit', before ?? 'first'],
    queryFn: () => api.admin.audit({ limit: LIMIT, before }),
    placeholderData: keepPreviousData,
  });
  const items = q.data ?? [];
  const last = items[items.length - 1];
  const hasNext = items.length === LIMIT;

  return (
    <>
      <PageHeader title="Audit log" description="Security and admin events across all accounts, newest first." />
      {q.isPending ? (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-10" />)}
        </div>
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : items.length === 0 && page === 1 ? (
        <EmptyState icon={ScrollText} title="Nothing logged yet" />
      ) : (
        <>
          <TableWrap>
            <table className="w-full" aria-label="Audit log">
              <thead className="border-b border-border">
                <tr>
                  <th className={th}>When</th>
                  <th className={th}>What</th>
                  <th className={th}>Who</th>
                  <th className={th}>About</th>
                  <th className={th}>From</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {items.map((e) => (
                  <tr key={e.id}>
                    <td className={`${td} whitespace-nowrap`}>{fmtDate(e.createdAt)}</td>
                    <td className={td}>{e.action === 'admin.user_role_changed' && e.meta?.to ? (e.meta.to === 'admin' ? 'Admin access given' : 'Admin access removed') : actionLabel(e.action)}</td>
                    <td className={`${td} break-all`}>{e.actorEmail ?? (e.actor === 'system' ? 'System' : e.actor)}</td>
                    <td className={`${td} break-all text-muted-foreground`}>{e.targetEmail ?? e.target ?? ''}</td>
                    <td className={`${td} text-muted-foreground`}>{e.ip ?? ''}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
          <div className="mt-3 flex items-center justify-between text-sm">
            <span className="text-muted-foreground">Page {page}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" disabled={q.isFetching || page <= 1} onClick={() => setCursors((c) => c.slice(0, -1))}>
                Newer
              </Button>
              <Button variant="outline" size="sm" disabled={q.isFetching || !hasNext} onClick={() => last && setCursors((c) => [...c, last.createdAt])}>
                Older
              </Button>
            </div>
          </div>
        </>
      )}
    </>
  );
}
