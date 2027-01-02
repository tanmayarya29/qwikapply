'use client';
import { Suspense, useMemo, useState } from 'react';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink, KanbanSquare, Loader2, RotateCcw, Search, Trash2 } from 'lucide-react';
import { api, type Application } from '@/lib/api';
import { applyingNowText, canRemove, canResume, canRetry, normPlatform, platformLabel, searchApplications, SORTS, sortApplications, type SortKey } from '@/lib/application-view';
import { errorMessage, keys } from '@/lib/queries';
import { useLiveSteps } from '@/lib/realtime';
import { applicationSkipReason, groupByStage, needsYou, plainFailureReason, STAGES, stageOfApp, type Stage } from '@/lib/status';
import { cn, timeAgo } from '@/lib/utils';
import { Badge, Card, EmptyState, ErrorState, PageHeader, Skeleton, StatusBadge } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { Sheet } from '@/components/ui/sheet';
import { tabIds, Tabs } from '@/components/ui/tabs';
import { Button, buttonVariants } from '@/components/ui/button';
import { ApplicationDetail } from '@/components/app/application-detail';
import { WhoCanApplyBadges } from '@/components/app/who-can-apply';
import { KnownPeopleBadge } from '@/components/app/known-people';
import { useApplicationActions } from '@/components/app/application-actions';
import { postedOn } from '@/components/app/job-detail';

type Tab = Stage | 'all';
const TABS: { id: Tab; label: string; hint: string }[] = [{ id: 'all', label: 'All', hint: 'Everything in one list' }, ...STAGES];
const PAGE = 50;

/** Keeps the choice in the address, so a link or a reload shows the same list. */
function setParam(name: string, value: string) {
  const params = new URLSearchParams(window.location.search);
  if (value === 'all') params.delete(name); else params.set(name, value);
  const query = params.toString();
  window.history.replaceState(null, '', query ? `?${query}` : window.location.pathname);
}

function AppCard({ app, selected, onToggle, onOpen }: { app: Application; selected: boolean; onToggle: () => void; onOpen: () => void }) {
  const stage = stageOfApp(app);
  const needs = needsYou(app);
  const { run } = useApplicationActions();
  const step = useLiveSteps()[app.id]?.message;
  const company = app.job.company.name;
  return (
    <Card className={cn('flex gap-2.5 p-3.5 transition-colors hover:border-primary/40', selected && 'ring-2 ring-primary')}>
      <label className="-m-2.5 flex size-10 shrink-0 cursor-pointer items-center justify-center">
        <input
          type="checkbox"
          checked={selected}
          onChange={onToggle}
          aria-label={`Select ${app.job.title} at ${company}`}
          className="size-5 accent-[var(--color-primary)]"
        />
      </label>
      <div className="min-w-0 flex-1">
        {/* The title's button covers the card's text, so the whole of it opens the details. */}
        <div className="relative rounded-lg hover:opacity-80">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <h2 className="truncate font-medium">
                <button type="button" onClick={onOpen} aria-haspopup="dialog" className="max-w-full truncate text-left after:absolute after:inset-0">{app.job.title}</button>
              </h2>
              <p className="truncate text-sm text-muted-foreground">{company}</p>
            </div>
            <StatusBadge app={app} className="shrink-0" />
          </div>
          {needs && <p className="mt-2 text-sm">{needs.text}</p>}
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
        </div>
        {(needs || canRetry(app) || canResume(app)) && (
          <div className="mt-2 flex flex-wrap gap-2">
            {needs && (needs.href ? (
              <Link href={needs.href} className={buttonVariants({ size: 'sm', variant: 'outline' })}>{needs.action}<span className="sr-only">: {app.job.title} at {company}</span></Link>
            ) : (
              <a href={app.job.url} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: 'sm', variant: 'outline' })}>
                {needs.action}<ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">: {app.job.title} at {company} (opens in a new tab)</span>
              </a>
            ))}
            {(canRetry(app) || canResume(app)) && <Button
              size="sm"
              variant="outline"
              loading={run.isPending && run.variables?.id === app.id}
              onClick={() => run.mutate({ id: app.id, kind: canRetry(app) ? 'retry' : 'resume', company })}
              aria-label={`${canRetry(app) ? 'Retry' : 'Resume'} ${app.job.title} at ${company}`}
            >
              {canRetry(app) ? <><RotateCcw className="size-4" aria-hidden />Retry</> : 'Resume'}
            </Button>}
          </div>
        )}
      </div>
    </Card>
  );
}

function ApplicationsView() {
  const searchParams = useSearchParams();
  const urlStage = searchParams.get('stage');
  const tab: Tab = TABS.find((t) => t.id === urlStage)?.id ?? 'all';
  const urlPlatform = searchParams.get('platform');
  const platform = !urlPlatform || urlPlatform === 'all' ? 'all' : normPlatform(urlPlatform);
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SortKey>('newest');
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Application | null>(null);
  const [shown, setShown] = useState(PAGE);
  const setTab = (value: string) => { setParam('stage', value); setShown(PAGE); };
  const setPlatform = (value: string) => { setParam('platform', value); setShown(PAGE); };
  const q = useQuery({ queryKey: [...keys.applications, 'all'], queryFn: () => api.applications.list() });
  const { archive } = useApplicationActions();
  const live = useLiveSteps();

  const platforms = useMemo(() => {
    const totals = new Map<string, number>();
    for (const a of q.data ?? []) {
      const p = normPlatform(a.job.platform);
      totals.set(p, (totals.get(p) ?? 0) + 1);
    }
    if (platform !== 'all' && !totals.has(platform)) totals.set(platform, 0);
    return [...totals].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  }, [q.data, platform]);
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
  // Empty stages stay out of the way, apart from the one that is open.
  const tabs = TABS.filter((t) => t.id === 'all' || t.id === tab || count(t.id) > 0).map((t) => ({ id: t.id, label: t.label, count: q.data ? count(t.id) : undefined }));
  const panel = tabIds('stage', tab);
  const applying = (q.data ?? []).filter((a) => a.status === 'applying');
  const tabMeta = TABS.find((t) => t.id === tab)!;
  const selectedVisible = current.filter((a) => selected.has(a.id));
  const removable = selectedVisible.filter(canRemove);

  const toggle = (id: string) => setSelected((s) => { const n = new Set(s); if (n.has(id)) n.delete(id); else n.add(id); return n; });

  return (
    <>
      <PageHeader
        title="Applications"
        description="Everything you’ve queued, sent and heard back on."
        actions={applying.length > 0 ? (
          <p role="status" className="inline-flex max-w-full items-center gap-2 rounded-full bg-accent px-3 py-1.5 text-sm text-accent-foreground">
            <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />
            <span className="truncate">{applyingNowText(applying[0].job.company.name, live[applying[0].id]?.message)}</span>
            {applying.length > 1 && <span className="shrink-0">+{applying.length - 1} more</span>}
          </p>
        ) : undefined}
      />
      <Tabs tabs={tabs} value={tab} onChange={setTab} label="Application stage" idPrefix="stage" className="mb-4" />

      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div className="min-w-48 flex-1 max-sm:basis-full">
          <label htmlFor="app-search" className="mb-1 block text-sm font-medium">Search</label>
          <div className="relative">
            <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
            <Input id="app-search" type="search" value={query} onChange={(e) => { setQuery(e.target.value); setShown(PAGE); }} placeholder="Company or role" className="pl-9" />
          </div>
        </div>
        <div className="min-w-0 max-sm:flex-1">
          <label htmlFor="app-source" className="mb-1 block text-sm font-medium">Source</label>
          <Select id="app-source" className="w-full sm:w-auto" value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option value="all">All sources</option>
            {platforms.map(([p, total]) => <option key={p} value={p}>{platformLabel(p)} ({total})</option>)}
          </Select>
        </div>
        <div className="min-w-0 max-sm:flex-1">
          <label htmlFor="app-sort" className="mb-1 block text-sm font-medium">Sort by</label>
          <Select id="app-sort" className="w-full sm:w-auto" value={sort} onChange={(e) => { setSort(e.target.value as SortKey); setShown(PAGE); }}>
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

      <div id={panel.panel} role="tabpanel" tabIndex={0} aria-labelledby={panel.tab}>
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
          <>
          {tabMeta.id !== 'all' && <p className="mb-3 text-sm text-muted-foreground">{tabMeta.hint}.</p>}
          <ul className="grid grid-cols-1 gap-2 md:grid-cols-2">
            {current.slice(0, shown).map((a) => (
              <li key={a.id}><AppCard app={a} selected={selected.has(a.id)} onToggle={() => toggle(a.id)} onOpen={() => setOpen(a)} /></li>
            ))}
          </ul>
          {current.length > shown && (
            <div className="mt-4 flex flex-col items-center gap-2">
              <p className="text-sm text-muted-foreground">Showing {shown} of {current.length}</p>
              <Button variant="outline" onClick={() => setShown(shown + PAGE)}>Show {Math.min(PAGE, current.length - shown)} more</Button>
            </div>
          )}
          </>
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
