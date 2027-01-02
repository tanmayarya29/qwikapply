'use client';
import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Database, Search, SlidersHorizontal } from 'lucide-react';
import { platformLabel } from '@/lib/application-view';
import { Badge } from '@/components/ui/card';
import { tabIds, Tabs } from '@/components/ui/tabs';
import { ApplyMany } from '@/components/app/apply-many';
import { AlertLeads } from '@/components/app/alert-leads';
import { JobSearchLinks } from '@/components/app/job-search-links';
import { JobCard } from '@/components/app/job-card';
import { api, type JobSourceSummary } from '@/lib/api';
import { errorMessage, keys, useFollows } from '@/lib/queries';
import { emptyJobsMessage, freshnessLine, UNREVIEWED_NOTE, type WhereFilter } from '@/lib/match-view';
import { cn, timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import Link from 'next/link';

type Posted = 'any' | 'day' | 'week';
const WHERE_QUERY: Record<WhereFilter, { place?: 'home'; remote?: 'open'; visa?: 'likely' | 'stated' }> = {
  any: {}, home: { place: 'home' }, remote: { remote: 'open' }, visa_likely: { visa: 'likely' }, visa_stated: { visa: 'stated' },
};

const SOURCE_OPTIONS: [value: string, label: string][] = [
  ['', 'All sources'],
  ['linkedin', 'LinkedIn'],
  ['greenhouse', 'Greenhouse'],
  ['ashby', 'Ashby'],
  ['lever', 'Lever'],
  ['smartrecruiters', 'SmartRecruiters'],
  ['workable', 'Workable'],
  ['instahyre', 'Instahyre'],
  ['naukri', 'Naukri'],
  ['foundit', 'Foundit'],
  ['himalayas', 'Himalayas'],
  ['jobicy', 'Jobicy'],
  ['remoteok', 'Remote OK'],
  ['remotive', 'Remotive'],
  ['weworkremotely', 'We Work Remotely'],
  ['arbeitnow', 'Arbeitnow (EU/DE)'],
  ['platsbanken', 'Platsbanken (Sweden)'],
  ['recruitee', 'Recruitee'],
  ['personio', 'Personio'],
  ['usajobs', 'USAJOBS'],
  ['adzuna', 'Adzuna'],
  ['themuse', 'The Muse'],
];

const SOURCE_GROUP_META: { kind: JobSourceSummary['kind']; title: string; subtitle: string }[] = [
  { kind: 'ats', title: 'Company career pages', subtitle: 'Read every 3 hours. We can send applications on Greenhouse, Lever, Ashby and Workable.' },
  { kind: 'feed', title: 'Public job boards', subtitle: 'Read every 6 hours: remote boards, Germany, Sweden, Recruitee and Personio.' },
  { kind: 'extension', title: 'Through the browser extension', subtitle: 'Read from the sites you are signed in to in Chrome: LinkedIn, Instahyre, Naukri and Foundit.' },
  { kind: 'connector', title: 'Boards that need a key', subtitle: 'USAJOBS, Adzuna and The Muse. Whoever runs QwikApply adds the keys to its .env file. Adzuna and The Muse are free for your own job search only.' },
];

export default function JobsPage() {
  const [tab, setTab] = useState<'matches' | 'sources'>('matches');
  const [minScore, setMinScore] = useState(0);
  const [posted, setPosted] = useState<Posted>('any');
  const [where, setWhere] = useState<WhereFilter>('any');
  const [platform, setPlatform] = useState('');
  const [sort, setSort] = useState<'home' | 'best' | 'newest'>('home');
  const [filtersOpen, setFiltersOpen] = useState(false);
  const filtersOn = [minScore > 0, posted !== 'any', where !== 'any', platform !== '', sort !== 'home'].filter(Boolean).length;
  const panel = tabIds('jobs', tab);
  const follows = useFollows();
  const q = useInfiniteQuery({
    queryKey: [...keys.jobs, minScore, posted, where, platform, sort],
    queryFn: ({ pageParam }) => api.jobs.feed({ minScore: minScore || undefined, postedWithin: posted === 'any' ? undefined : posted, platform: platform || undefined, ...WHERE_QUERY[where], sort, cursor: pageParam, limit: 20 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const sources = useQuery({ queryKey: [...keys.jobs, 'sources'], queryFn: api.jobs.sources });
  const freshness = useQuery({ queryKey: [...keys.jobs, 'freshness'], queryFn: api.jobs.freshness });
  const prefs = useQuery({ queryKey: keys.preferences, queryFn: api.preferences.get });
  const empty = emptyJobsMessage({ minScore, posted, where, follows: follows.data?.length ?? 0, roles: prefs.data?.roles?.length ?? 0 });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];
  const totalActive = (sources.data ?? []).reduce((sum, s) => sum + s.active, 0);

  const refresh = useMutation({
    mutationFn: api.matching.run,
    onSuccess: () => toast.success('Looking for new matches. This takes a minute.'),
    onError: (e) => toast.error(errorMessage(e)),
  });

  return (
    <>
      <PageHeader
        title="Jobs"
        description={freshnessLine(freshness.data)}
        actions={
          <Button variant="outline" size="sm" onClick={() => refresh.mutate()} loading={refresh.isPending}>
            <Search className="size-4" aria-hidden /> Find new matches
          </Button>
        }
      />
      <Tabs
        tabs={[
          { id: 'matches', label: 'Matches', icon: Search },
          { id: 'sources', label: 'Sources', icon: Database, count: totalActive || undefined },
        ]}
        value={tab}
        onChange={(t) => setTab(t as typeof tab)}
        label="Jobs view"
        idPrefix="jobs"
        className="mb-4"
      />

      {tab === 'sources' ? (
        <div role="tabpanel" id={panel.panel} aria-labelledby={panel.tab} className="space-y-6">
          {sources.isLoading ? (
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-28" />)}</div>
          ) : sources.isError ? (
            <ErrorState message={errorMessage(sources.error)} onRetry={() => sources.refetch()} />
          ) : (
            SOURCE_GROUP_META.map((grp) => {
              const rows = (sources.data ?? []).filter((s) => s.kind === grp.kind);
              if (!rows.length && grp.kind === 'connector') {
                return (
                  <section key={grp.kind} className="space-y-2">
                    <h2 className="text-sm font-semibold">{grp.title}</h2>
                    <p className="text-sm text-muted-foreground">{grp.subtitle}</p>
                  </section>
                );
              }
              if (!rows.length) return null;
              return (
                <section key={grp.kind} className="space-y-3">
                  <div>
                    <h2 className="text-sm font-semibold">{grp.title}</h2>
                    <p className="text-xs text-muted-foreground">{grp.subtitle}</p>
                  </div>
                  <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
                    {rows.map((s) => (
                      <Card key={s.platform} className="flex flex-col justify-between gap-3 p-4 transition-colors hover:border-primary/40">
                        <div>
                          <div className="flex items-center justify-between gap-2">
                            <h3 className="font-medium">{platformLabel(s.platform)}</h3>
                            <Badge tone={s.active > 0 ? 'success' : 'neutral'}>{s.active.toLocaleString()} active</Badge>
                          </div>
                          <p className="mt-1 text-xs text-muted-foreground">
                            {s.total.toLocaleString()} in total{s.lastSyncedAt ? `, read ${timeAgo(s.lastSyncedAt)}` : ''}
                          </p>
                        </div>
                        <div>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              setPlatform(s.platform);
                              setTab('matches');
                            }}
                          >
                            View matches
                          </Button>
                        </div>
                      </Card>
                    ))}
                  </div>
                </section>
              );
            })
          )}
        </div>
      ) : (
      <div role="tabpanel" id={panel.panel} aria-labelledby={panel.tab}>
      <Button variant="outline" className="mb-3 md:hidden" aria-expanded={filtersOpen} aria-controls="job-filters" onClick={() => setFiltersOpen(!filtersOpen)}>
        <SlidersHorizontal className="size-4" aria-hidden />Filters{filtersOn > 0 && ` (${filtersOn} on)`}
      </Button>
      <div id="job-filters" className={cn('mb-4 flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card p-3 md:flex', filtersOpen ? 'flex' : 'hidden')}>
        <div className="flex items-center gap-2">
        <label htmlFor="minscore" className="text-sm font-medium">Show</label>
        <Select id="minscore" className="w-auto" value={minScore} onChange={(e) => setMinScore(Number(e.target.value))}>
          <option value={0}>All matches</option>
          <option value={60}>60% and up</option>
          <option value={70}>70% and up</option>
          <option value={80}>80% and up</option>
          <option value={90}>90% and up</option>
        </Select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="posted" className="text-sm font-medium">Posted</label>
          <Select id="posted" className="w-auto" value={posted} onChange={(e) => setPosted(e.target.value as Posted)}>
            <option value="any">Any time</option>
            <option value="day">Last 24 hours</option>
            <option value="week">Last 7 days</option>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="where" className="text-sm font-medium">Where</label>
          <Select id="where" className="w-auto" value={where} onChange={(e) => setWhere(e.target.value as WhereFilter)}>
            <option value="any">Anywhere</option>
            <option value="home">In my country</option>
            <option value="remote">Remote, open to my country</option>
            <option value="visa_likely">Abroad, visa offered or likely</option>
            <option value="visa_stated">Abroad, post offers a visa</option>
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="source" className="text-sm font-medium">Source</label>
          <Select id="source" className="w-auto" value={platform} onChange={(e) => setPlatform(e.target.value)}>
            {(() => {
              const seen = new Set<string>();
              const opts: [string, string][] = [];
              for (const [val, label] of SOURCE_OPTIONS) {
                if (!seen.has(val)) { seen.add(val); opts.push([val, label]); }
              }
              for (const s of sources.data ?? []) {
                if (!seen.has(s.platform)) { seen.add(s.platform); opts.push([s.platform, platformLabel(s.platform)]); }
              }
              if (platform && !seen.has(platform)) opts.push([platform, platformLabel(platform)]);
              return opts.map(([val, label]) => <option key={val || 'all'} value={val}>{label}</option>);
            })()}
          </Select>
        </div>
        <div className="flex items-center gap-2">
          <label htmlFor="sort" className="text-sm font-medium">Sort by</label>
          <Select id="sort" className="w-auto" value={sort} onChange={(e) => setSort(e.target.value as typeof sort)}>
            <option value="home">My country first</option>
            <option value="best">Best match</option>
            <option value="newest">Newest</option>
          </Select>
        </div>
      </div>

      {items.some((i) => i.matchSource !== 'ai') && <p className="mb-4 text-sm text-muted-foreground">{UNREVIEWED_NOTE}</p>}

      {q.isLoading ? (
        <div className="space-y-3">{[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-36" />)}</div>
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : items.length === 0 ? (
        <EmptyState
          icon={Search}
          title={empty.title}
          description={empty.description}
          action={empty.action && <Link href={empty.action.href}><Button>{empty.action.label}</Button></Link>}
        />
      ) : (
        <>
          <ApplyMany items={items} />
          <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
            {items.map((it) => (
              <li key={it.id}>
                <JobCard item={it} />
              </li>
            ))}
          </ul>
          {q.hasNextPage && (
            <div className="mt-4 text-center">
              <Button variant="outline" onClick={() => q.fetchNextPage()} loading={q.isFetchingNextPage}>
                Show more
              </Button>
            </div>
          )}
        </>
      )}

      <p className="my-4 text-sm">
        Looking for a government job in India? <Link href="/gov-jobs" className="font-medium text-primary underline underline-offset-2">Track official openings and prepare your documents</Link>
      </p>
      <AlertLeads />
      {prefs.data && <JobSearchLinks roles={prefs.data.roles} places={prefs.data.locations} />}
      </div>
      )}
    </>
  );
}
