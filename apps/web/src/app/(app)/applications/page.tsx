'use client';
import { Suspense, useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { KanbanSquare, Loader2, RotateCcw, Search, Trash2 } from 'lucide-react';
import { api, type Application } from '@/lib/api';
import { applyingNowText, canRemove, canResume, canRetry, platformLabel, searchApplications, SORTS, sortApplications, type SortKey } from '@/lib/application-view';
import { errorMessage, keys } from '@/lib/queries';
import { useLiveSteps } from '@/lib/realtime';
import { applicationSkipReason, groupByStage, plainFailureReason, STAGES, stageOf, type Stage } from '@/lib/status';
import { cn, timeAgo } from '@/lib/utils';
import { Badge, Card, EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { Sheet } from '@/components/ui/sheet';
import { onTabListKeyDown } from '@/components/ui/tablist';
import { Button } from '@/components/ui/button';
import { ApplicationDetail } from '@/components/app/application-detail';
import { WhoCanApplyBadges } from '@/components/app/who-can-apply';
import { KnownPeopleBadge } from '@/components/app/known-people';
import { useApplicationActions } from '@/components/app/application-actions';
import { postedOn } from '@/components/app/job-detail';

type Tab = Stage | 'all';
const TABS: { id: Tab; label: string; hint: string }[] = [{ id: 'all', label: 'All', hint: 'Everything in one list' }, ...STAGES];
const normPlatform = (p: string | null | undefined) => (p ?? '').trim().toLowerCase() || 'generic';
const SUBMITTED_SET = new Set(['submitted', 'applied', 'screening', 'interviewing', 'offered', 'rejected']);

function AppCard({ app, selected, onToggle, onOpen }: { app: Application; selected: boolean; onToggle: () => void; onOpen: () => void }) {
  const stage = stageOf(app.status);
  const { run } = useApplicationActions();
  const step = useLiveSteps()[app.id]?.message;
  const company = app.job.company.name;
  return (
    <Card className={cn('flex gap-2.5 p-3.5 transition-colors hover:border-primary/40', selected && 'ring-2 ring-primary')}>
      <input
        type="checkbox"
        checked={selected}
        onChange={onToggle}
        aria-label={`Select ${app.job.title} at ${company}`}
        className="mt-1 size-5 shrink-0 accent-[var(--color-primary)]"
      />
      <div className="min-w-0 flex-1">
        <button type="button" onClick={onOpen} aria-haspopup="dialog" className="block w-full rounded-lg text-left hover:opacity-80">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="truncate font-medium">{app.job.title}</p>
              <p className="truncate text-sm text-muted-foreground">{company}</p>
            </div>
            <StatusBadge status={app.status} />
          </div>
          {stage === 'failed' && <p className="mt-2 text-sm text-danger">{plainFailureReason(app.lastError)}</p>}
          {applicationSkipReason(app) && <p className="mt-2 text-sm text-muted-foreground">{applicationSkipReason(app)}</p>}
          {app.status === 'applying' && (
            <p className="mt-2 flex items-center gap-1.5 text-sm text-info">
              <Loader2 className="size-3.5 animate-spin" aria-hidden />{step ?? 'Working on it'}
            </p>
          )}
          <p className="mt-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
            <Badge tone="neutral">{platformLabel(app.job.platform)}</Badge>
            <KnownPeopleBadge company={company} />
            <WhoCanApplyBadges job={{ visa: app.job.visa }} />
            {app.job.postedAt && <span>Posted <time dateTime={app.job.postedAt}>{postedOn(app.job.postedAt)}</time></span>}
            <span>{app.appliedAt ? `Applied ${timeAgo(app.appliedAt)}` : `Updated ${timeAgo(app.updatedAt)}`}</span>
          </p>
        </button>
        {(canRetry(app) || canResume(app)) && (
          <div className="mt-2">
            <Button
              size="sm"
              variant="outline"
              loading={run.isPending && run.variables?.id === app.id}
              onClick={() => run.mutate({ id: app.id, kind: canRetry(app) ? 'retry' : 'resume', company })}
              aria-label={`${canRetry(app) ? 'Retry' : 'Resume'} ${app.job.title} at ${company}`}
            >
              {canRetry(app) ? <><RotateCcw className="size-4" aria-hidden />Retry</> : 'Resume'}
            </Button>
          </div>
        )}
      </div>
    </Card>
  );
}

function ApplicationsView() {
  const searchParams = useSearchParams();
  const urlPlatform = searchParams.get('platform')?.trim().toLowerCase() || null;
  const [tab, setTab] = useState<Tab>('all');
  const [pickedPlatform, setPickedPlatform] = useState<{ base: string | null; value: string } | null>(null);
  const platform = pickedPlatform && pickedPlatform.base === urlPlatform ? pickedPlatform.value : (urlPlatform ?? 'all');
  const setPlatform = (value: string) => setPickedPlatform({ base: urlPlatform, value });
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('newest');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Application | null>(null);
  const q = useQuery({ queryKey: [...keys.applications, 'all'], queryFn: () => api.applications.list() });
  const { archive } = useApplicationActions();
  const live = useLiveSteps();

  const platformSummary = useMemo(() => {
    const map = new Map<string, { platform: string; total: number; submitted: number }>();
    for (const a of q.data ?? []) {
      const p = normPlatform(a.job.platform);
      const cur = map.get(p) ?? { platform: p, total: 0, submitted: 0 };
      cur.total++;
      if (SUBMITTED_SET.has(a.status)) cur.submitted++;
      map.set(p, cur);
    }
    return Array.from(map.values()).sort((a, b) => b.submitted - a.submitted || b.total - a.total || a.platform.localeCompare(b.platform));
  }, [q.data]);
  const filteredByPlatform = useMemo(
    () => (platform === 'all' ? (q.data ?? []) : (q.data ?? []).filter((a) => normPlatform(a.job.platform) === platform)),
    [q.data, platform],
  );
  const groups = useMemo(() => groupByStage(filteredByPlatform), [filteredByPlatform]);
  const current = useMemo(
    () => sortApplications(searchApplications(tab === 'all' ? filteredByPlatform : groups[tab], query), sort),
    [filteredByPlatform, groups, tab, query, sort],
  );
  const count = (t: Tab) => (t === 'all' ? filteredByPlatform.length : groups[t].length);
  const applying = (q.data ?? []).filter((a) => a.status === 'applying');
  const tabMeta = TABS.find((t) => t.id === tab)!;
  const selectedVisible = current.filter((a) => selected.has(a.id));
  const removable = selectedVisible.filter(canRemove);

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <PageHeader
        title="Applications"
        description="Everything you’ve queued, sent and heard back on — across LinkedIn, Instahyre, Naukri, Foundit, and company sites."
        actions={applying.length > 0 ? (
          <p role="status" className="inline-flex max-w-full items-center gap-2 rounded-full bg-accent px-3 py-1.5 text-sm text-accent-foreground">
            <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
            <span className="truncate">{applyingNowText(applying[0].job.company.name, live[applying[0].id]?.message)}</span>
            {applying.length > 1 && <span className="shrink-0">+{applying.length - 1} more</span>}
          </p>
        ) : undefined}
      />
      {(q.data?.length ?? 0) > 0 && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {[
            { label: 'Total', value: filteredByPlatform.length },
            { label: 'Submitted', value: filteredByPlatform.filter((a) => SUBMITTED_SET.has(a.status)).length },
            { label: 'Needs you', value: groups.needs_you.length },
            { label: 'In progress', value: groups.in_progress.length },
            { label: 'Failed', value: groups.failed.length },
          ].map((stat) => (
            <div key={stat.label} className="rounded-xl border border-border bg-card px-3 py-2">
              <p className="text-xs text-muted-foreground">{stat.label}</p>
              <p className="text-lg font-semibold tabular-nums">{stat.value}</p>
            </div>
          ))}
        </div>
      )}
      {platformSummary.length > 0 && (
        <div role="group" aria-label="Filter by source" className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1">
          <button
            type="button"
            onClick={() => setPlatform('all')}
            aria-pressed={platform === 'all'}
            className={cn(
              'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium',
              platform === 'all' ? 'border-foreground bg-foreground text-background' : 'border-border bg-card hover:bg-muted',
            )}
          >
            All sources
            <span className="tabular-nums opacity-75">{q.data?.length ?? 0}</span>
          </button>
          {platformSummary.map((s) => (
            <button
              key={s.platform}
              type="button"
              onClick={() => setPlatform(s.platform)}
              aria-pressed={platform === s.platform}
              className={cn(
                'inline-flex min-h-9 shrink-0 items-center gap-1.5 rounded-full border px-3 text-xs font-medium',
                platform === s.platform ? 'border-foreground bg-foreground text-background' : 'border-border bg-card hover:bg-muted',
              )}
            >
              {platformLabel(s.platform)}
              <span className="tabular-nums opacity-75">{s.submitted}/{s.total}</span>
            </button>
          ))}
        </div>
      )}
      <div role="tablist" aria-label="Application stage" onKeyDown={onTabListKeyDown} className="-mx-4 mb-3 flex gap-2 overflow-x-auto px-4 pb-1">
        {TABS.map((s) => (
          <button
            key={s.id}
            role="tab"
            id={`tab-${s.id}`}
            type="button"
            aria-selected={tab === s.id}
            tabIndex={tab === s.id ? 0 : -1}
            aria-controls="stage-panel"
            onClick={() => setTab(s.id)}
            className={cn(
              'inline-flex min-h-10 shrink-0 items-center gap-2 rounded-full border px-4 text-sm font-medium',
              tab === s.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted',
            )}
          >
            {s.label}
            <span className={cn('rounded-full px-1.5 text-xs tabular-nums', tab === s.id ? 'bg-black/20' : 'bg-muted')}>{count(s.id)}</span>
          </button>
        ))}
      </div>

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1">
          <label htmlFor="app-search" className="mb-1 block text-sm font-medium">Search</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="app-search" type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Company or role" className="pl-9" />
          </div>
        </div>
        <div>
          <label htmlFor="app-sort" className="mb-1 block text-sm font-medium">Sort by</label>
          <Select id="app-sort" className="w-auto" value={sort} onChange={(e) => setSort(e.target.value as SortKey)}>
            {SORTS.map((s) => <option key={s.id} value={s.id}>{s.label}</option>)}
          </Select>
        </div>
      </div>

      {selectedVisible.length > 0 && (
        <div role="region" aria-label="Selected applications" className="mb-3 flex flex-wrap items-center gap-2 rounded-xl border border-border bg-surface p-2">
          <p role="status" className="px-2 text-sm font-medium">{selectedVisible.length} selected</p>
          <Button
            size="sm"
            variant="danger"
            disabled={removable.length === 0}
            loading={archive.isPending}
            onClick={() =>
              archive.mutate(
                { ids: removable.map((a) => a.id), archived: true },
                {
                  onSuccess: (res) => {
                    const done = new Set(res.results.filter((r) => r.success).map((r) => r.id));
                    setSelected((prev) => new Set([...prev].filter((id) => !done.has(id))));
                  },
                },
              )
            }
          >
            <Trash2 className="size-4" aria-hidden />Remove{removable.length ? ` ${removable.length}` : ''}
          </Button>
          {removable.length < selectedVisible.length && <p className="text-xs text-muted-foreground">Ones in progress can’t be removed.</p>}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())}>Clear</Button>
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set(current.map((a) => a.id)))}>Select all {current.length}</Button>
        </div>
      )}

      <div id="stage-panel" role="tabpanel" tabIndex={0} aria-labelledby={`tab-${tab}`}>
        {q.isLoading ? (
          <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-20" />)}</div>
        ) : q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : current.length === 0 ? (
          query.trim() ? (
            <EmptyState icon={Search} title="No matches" description={`Nothing in “${tabMeta.label}” matches “${query.trim()}”.`} action={<Button variant="outline" onClick={() => setQuery('')}>Clear search</Button>} />
          ) : (
            <EmptyState icon={KanbanSquare} title={`Nothing in “${tabMeta.label}”`} description={tabMeta.hint + '.'} />
          )
        ) : (
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {current.map((a) => (
              <li key={a.id}><AppCard app={a} selected={selected.has(a.id)} onToggle={() => toggle(a.id)} onOpen={() => setOpen(a)} /></li>
            ))}
          </ul>
        )}
      </div>

      <Sheet open={!!open} onOpenChange={(o) => !o && setOpen(null)} title={open?.job.title ?? ''} description={open?.job.company.name} size="lg">
        {open && <ApplicationDetail id={open.id} onClose={() => setOpen(null)} />}
      </Sheet>
    </>
  );
}

export default function ApplicationsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <ApplicationsView />
    </Suspense>
  );
}
