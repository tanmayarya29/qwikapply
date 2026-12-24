'use client';
import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Building2, ExternalLink, RefreshCw, Search, Trash2 } from 'lucide-react';
import { shortLocation } from '@/lib/application-view';
import { api, type Follow } from '@/lib/api';
import { errorMessage, keys, useFollows } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input } from '@/components/ui/form';
import { Sheet } from '@/components/ui/sheet';
import { ConfirmDialog } from './confirm-dialog';
import { FollowCompanies } from './follow-companies';

export function checkedLabel(lastChecked: string | null | undefined): string {
  return lastChecked ? `Checked ${timeAgo(lastChecked)}` : 'Not checked yet';
}

function CompanyDetail({ follow, open, onClose }: { follow: Follow; open: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const [filter, setFilter] = useState('');
  const [confirm, setConfirm] = useState(false);
  const detail = useQuery({ queryKey: [...keys.follows, follow.id], queryFn: () => api.discovery.followDetail(follow.id), enabled: open });
  const name = follow.company.name;

  const check = useMutation({
    mutationFn: () => api.discovery.checkNow(follow.id),
    onSuccess: (r) => {
      if (!r.supported) toast(`We can’t read ${name}’s careers site automatically yet, so there’s nothing to refresh.`);
      else toast.success(`Checked ${name}: ${r.fetched} open role${r.fetched === 1 ? '' : 's'} found.`);
      qc.invalidateQueries({ queryKey: keys.follows });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const unfollow = useMutation({
    mutationFn: () => api.discovery.unfollow(follow.id),
    onSuccess: () => {
      toast(`Stopped following ${name}.`);
      qc.invalidateQueries({ queryKey: keys.follows });
      onClose();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const roles = useMemo(() => {
    const q = filter.trim().toLowerCase();
    return (detail.data?.roles ?? []).filter((r) => !q || `${r.title} ${r.location ?? ''}`.toLowerCase().includes(q));
  }, [detail.data, filter]);
  const careers = follow.company.careerPageUrl ?? follow.careerUrl;

  return (
    <>
      <Sheet open={open} onOpenChange={(o) => !o && onClose()} title={name} description={checkedLabel(detail.data?.lastChecked ?? follow.lastChecked)}>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => check.mutate()} loading={check.isPending}>
              <RefreshCw className="size-4" aria-hidden />Check now
            </Button>
            <a className="inline-flex min-h-9 items-center gap-1 rounded-lg border border-input px-3 text-sm hover:bg-muted" href={careers} target="_blank" rel="noopener noreferrer">
              <ExternalLink className="size-4" aria-hidden />Careers page<span className="sr-only"> (opens in a new tab)</span>
            </a>
            <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
              <Trash2 className="size-4" aria-hidden />Unfollow
            </Button>
          </div>
          {!follow.company.atsProvider && (
            <p className="rounded-lg bg-muted p-3 text-xs text-muted-foreground">
              This company’s site isn’t one we can read automatically, so we can’t list its open roles. Use the careers page link.
            </p>
          )}
          <h3 className="text-base font-semibold">Open roles{detail.data ? ` (${detail.data.roles.length})` : ''}</h3>
          {detail.isLoading ? (
            <Skeleton className="h-24" />
          ) : detail.isError ? (
            <ErrorState message={errorMessage(detail.error)} onRetry={() => detail.refetch()} />
          ) : detail.data!.roles.length === 0 ? (
            <p className="text-sm text-muted-foreground">No open roles right now.</p>
          ) : (
            <>
              <Field label="Search roles" htmlFor={`roles-${follow.id}`}>
                <Input id={`roles-${follow.id}`} type="search" value={filter} onChange={(e) => setFilter(e.target.value)} />
              </Field>
              <ul className="divide-y divide-border">
                {roles.map((r) => (
                  <li key={r.id} className="py-2">
                    <a className="text-sm font-medium text-primary underline" href={r.url} target="_blank" rel="noopener noreferrer">
                      {r.title}<span className="sr-only"> (opens in a new tab)</span>
                    </a>
                    <p className="text-xs text-muted-foreground">
                      {[r.location && shortLocation(r.location), r.postedAt ? `Posted ${timeAgo(r.postedAt)}` : null].filter(Boolean).join(' · ') || 'No location listed'}
                    </p>
                  </li>
                ))}
                {roles.length === 0 && <li className="py-2 text-sm text-muted-foreground">No roles match that search.</li>}
              </ul>
            </>
          )}
        </div>
      </Sheet>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title={`Stop following ${name}?`}
        description="We’ll stop looking for new roles there. Jobs we already found stay in your list."
        confirmLabel="Unfollow"
        loading={unfollow.isPending}
        onConfirm={() => unfollow.mutate()}
      />
    </>
  );
}

export function CompaniesView() {
  const follows = useFollows();
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const list = useMemo(() => {
    const q = search.trim().toLowerCase();
    return (follows.data ?? []).filter((f) => !q || f.company.name.toLowerCase().includes(q));
  }, [follows.data, search]);
  const open = follows.data?.find((f) => f.id === openId);

  return (
    <div className="space-y-6">
      <Card className="p-4"><FollowCompanies showList={false} /></Card>
      {follows.isLoading ? (
        <Skeleton className="h-32" />
      ) : follows.isError ? (
        <ErrorState message={errorMessage(follows.error)} onRetry={() => follows.refetch()} />
      ) : follows.data!.length === 0 ? (
        <EmptyState icon={Building2} title="You’re not following any companies" description="Paste a careers page above and we’ll watch it for new roles." />
      ) : (
        <section aria-labelledby="followed">
          <div className="mb-3 flex flex-wrap items-end justify-between gap-3">
            <h2 id="followed" className="text-lg font-semibold">Following ({follows.data!.length})</h2>
            <div className="relative w-full sm:w-64">
              <label htmlFor="company-search" className="sr-only">Search companies</label>
              <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input id="company-search" type="search" className="pl-9" placeholder="Search companies" value={search} onChange={(e) => setSearch(e.target.value)} />
            </div>
          </div>
          {list.length === 0 ? (
            <p className="py-4 text-sm text-muted-foreground">No company matches that search.</p>
          ) : (
            <ul className="space-y-2">
              {list.map((f) => {
                const n = f.company._count?.jobListings ?? 0;
                return (
                  <li key={f.id}>
                    <Card className="flex flex-wrap items-center gap-3 p-3">
                      <Building2 className="size-5 shrink-0 text-primary" aria-hidden />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-medium">{f.company.name}</p>
                        <p className="text-xs text-muted-foreground">{n} open role{n === 1 ? '' : 's'} · {checkedLabel(f.lastChecked)}</p>
                      </div>
                      <Button variant="outline" size="sm" onClick={() => setOpenId(f.id)}>
                        View roles<span className="sr-only"> at {f.company.name}</span>
                      </Button>
                    </Card>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      )}
      {open && <CompanyDetail follow={open} open onClose={() => setOpenId(null)} />}
    </div>
  );
}
