'use client';
import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Users } from 'lucide-react';
import { api, type AdminUser } from '@/lib/api';
import { errorMessage, useMe } from '@/lib/queries';
import { Badge, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Input } from '@/components/ui/form';
import { Button } from '@/components/ui/button';
import { ConfirmDialog, fmtDate, Pager, TableWrap, td, th } from './common';

const PAGE_SIZE = 20;
type Change = { user: AdminUser; patch: { role?: 'user' | 'admin'; suspended?: boolean }; title: string; description: string; confirm: string };

export function AdminUsersView() {
  const qc = useQueryClient();
  const me = useMe();
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [page, setPage] = useState(1);
  const [pending, setPending] = useState<Change | null>(null);

  const q = useQuery({
    queryKey: ['admin', 'users', term, page],
    queryFn: () => api.admin.users({ search: term, page, pageSize: PAGE_SIZE }),
    placeholderData: keepPreviousData,
  });

  const update = useMutation({
    mutationFn: ({ user, patch }: Pick<Change, 'user' | 'patch'>) => api.admin.updateUser(user.id, patch),
    onSuccess: () => {
      toast.success('User updated.');
      setPending(null);
      qc.invalidateQueries({ queryKey: ['admin', 'users'] });
    },
    onError: (e) => {
      toast.error(errorMessage(e));
      setPending(null);
    },
  });

  function change(u: AdminUser, patch: Change['patch']) {
    const who = u.name || u.email;
    if (patch.suspended === true) {
      return setPending({ user: u, patch, title: `Suspend ${who}?`, description: 'They will be signed out and will not be able to use QwikApply or send applications until you restore them.', confirm: 'Suspend' });
    }
    if (patch.role === 'user') {
      return setPending({ user: u, patch, title: `Remove admin access for ${who}?`, description: 'They will no longer be able to open the admin console.', confirm: 'Remove admin' });
    }
    if (patch.role === 'admin') {
      return setPending({ user: u, patch, title: `Make ${who} an admin?`, description: `${u.email} will be able to see every account, suspend people, change AI routing, and give or remove admin access. We don’t check who owns a sign-up address, so make sure this account is theirs.`, confirm: 'Make admin' });
    }
    update.mutate({ user: u, patch });
  }

  const pageCount = q.data ? Math.ceil(q.data.total / PAGE_SIZE) : 1;

  return (
    <>
      <PageHeader title="Users" description="Search people, change roles and suspend accounts." />
      <form
        role="search"
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          setPage(1);
          setTerm(search.trim());
        }}
      >
        <Input aria-label="Search users" placeholder="Search by name or email" value={search} onChange={(e) => setSearch(e.target.value)} />
        <Button type="submit" variant="secondary">
          Search
        </Button>
      </form>

      {q.isPending ? (
        <div className="space-y-2" aria-busy="true">
          {[0, 1, 2, 3, 4].map((i) => <Skeleton key={i} className="h-12" />)}
        </div>
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : q.data.items.length === 0 ? (
        <EmptyState icon={Users} title="No users found" description={term ? 'Try a different name or email.' : undefined} />
      ) : (
        <>
          <TableWrap>
            <table className="w-full" aria-label="Users">
              <thead className="border-b border-border">
                <tr>
                  <th className={th}>User</th>
                  <th className={th}>Plan</th>
                  <th className={th}>Applications</th>
                  <th className={th}>Joined</th>
                  <th className={th}>Admin</th>
                  <th className={th}>Suspended</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {q.data.items.map((u) => {
                  const isSelf = u.id === me.data?.id;
                  return (
                    <tr key={u.id}>
                      <td className={td}>
                        <div className="font-medium">{u.name}</div>
                        <div className="text-xs text-muted-foreground">{u.email}</div>
                      </td>
                      <td className={td}>
                        <Badge tone="neutral">{u.plan}</Badge>
                      </td>
                      <td className={`${td} tabular-nums`}>{u.applicationsCount}</td>
                      <td className={td}>{fmtDate(u.createdAt)}</td>
                      <td className={td}>
                        <input
                          type="checkbox"
                          className="size-5 accent-primary"
                          aria-label={`Admin: ${u.email}`}
                          checked={u.role === 'admin'}
                          disabled={isSelf || update.isPending}
                          onChange={(e) => change(u, { role: e.target.checked ? 'admin' : 'user' })}
                        />
                      </td>
                      <td className={td}>
                        <input
                          type="checkbox"
                          className="size-5 accent-primary"
                          aria-label={`Suspended: ${u.email}`}
                          checked={u.suspended}
                          disabled={isSelf || update.isPending}
                          onChange={(e) => change(u, { suspended: e.target.checked })}
                        />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </TableWrap>
          <Pager page={page} pageCount={pageCount} onPage={setPage} disabled={q.isFetching} />
        </>
      )}

      <ConfirmDialog
        open={!!pending}
        title={pending?.title ?? ''}
        description={pending?.description ?? ''}
        confirmLabel={pending?.confirm ?? 'Confirm'}
        loading={update.isPending}
        onCancel={() => setPending(null)}
        onConfirm={() => pending && update.mutate(pending)}
      />
    </>
  );
}
