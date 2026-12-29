'use client';
import { useState } from 'react';
import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink, MapPin, Search } from 'lucide-react';
import { appliesAtSource, platformLabel, shortLocation } from '@/lib/application-view';
import { Badge } from '@/components/ui/card';
import { Sheet } from '@/components/ui/sheet';
import { ApplyMany } from '@/components/app/apply-many';
import { ConfirmDialog } from '@/components/app/confirm-dialog';
import { AlertLeads } from '@/components/app/alert-leads';
import { JobSearchLinks } from '@/components/app/job-search-links';
import { KnownPeopleBadge, KnownPeoplePanel } from '@/components/app/known-people';
import { WhoCanApplyBadges } from '@/components/app/who-can-apply';
import { JobDetails, postedOn } from '@/components/app/job-detail';
import { api, type FeedItem } from '@/lib/api';
import { breaksRule, errorMessage, keys, useFollows } from '@/lib/queries';
import { emptyJobsMessage, freshnessLine, UNREVIEWED_NOTE, type WhereFilter } from '@/lib/match-view';
import { Button, buttonVariants } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/form';
import { ScoreBadge } from '@/components/app/score-badge';
import Link from 'next/link';

function JobCard({ item }: { item: FeedItem }) {
  const qc = useQueryClient();
  const [details, setDetails] = useState(false);
  const [warning, setWarning] = useState<string | null>(null);
  const done = () => {
    qc.invalidateQueries({ queryKey: keys.jobs });
    qc.invalidateQueries({ queryKey: keys.applications });
    qc.invalidateQueries({ queryKey: keys.inbox });
    qc.invalidateQueries({ queryKey: keys.stats });
  };
  const apply = useMutation({
    mutationFn: (anyway: boolean) => api.jobs.apply(item.id, anyway),
    onSuccess: () => {
      toast.success(`Applying to ${item.job.company.name}. We’ll tell you if we need anything.`);
      setWarning(null);
      setDetails(false);
      done();
    },
    onError: (e) => (breaksRule(e) ? setWarning(errorMessage(e)) : toast.error(errorMessage(e))),
  });
  const skip = useMutation({
    mutationFn: () => api.jobs.skip(item.id),
    onSuccess: () => {
      toast('Skipped. We won’t show this one again.');
      done();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const busy = apply.isPending || skip.isPending;
  const actions = (
    <>
      {appliesAtSource(item.job.platform) ? (
        <a href={item.job.url} target="_blank" rel="noopener noreferrer" className={buttonVariants()}>
          Apply on {platformLabel(item.job.platform)} <ExternalLink className="size-4" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
        </a>
      ) : (
        <Button onClick={() => apply.mutate(false)} loading={apply.isPending} disabled={busy} aria-label={`Apply now to ${item.job.title} at ${item.job.company.name}`}>
          Apply now
        </Button>
      )}
      <Button variant="outline" onClick={() => skip.mutate(undefined, { onSuccess: () => setDetails(false) })} loading={skip.isPending} disabled={busy} aria-label={`Skip ${item.job.title}`}>
        Skip
      </Button>
    </>
  );

  return (
    <Card className="p-4">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold leading-snug">{item.job.title}</h2>
          <p className="text-sm text-muted-foreground">{item.job.company.name}</p>
        </div>
        <ScoreBadge score={item.matchScore} />
      </div>
      {item.job.location && (
        <p className="mt-2 flex items-center gap-1 text-sm text-muted-foreground">
          <MapPin className="size-4" aria-hidden /> {shortLocation(item.job.location)}
        </p>
      )}
      <p className="mt-2 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
        <Badge tone="neutral">{platformLabel(item.job.platform)}</Badge>
        <KnownPeopleBadge company={item.job.company.name} />
        <WhoCanApplyBadges job={item.job} />
        {item.job.salary && <span>{item.job.salary}</span>}
        {item.job.jobType && <span>{item.job.jobType}</span>}
        {item.job.postedAt && <span>Posted <time dateTime={item.job.postedAt}>{postedOn(item.job.postedAt)}</time></span>}
      </p>
      {item.matchReason && <p className="mt-2 text-sm">{item.matchReason}</p>}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {actions}
        <Button variant="ghost" onClick={() => setDetails(true)} aria-haspopup="dialog" aria-label={`Details for ${item.job.title} at ${item.job.company.name}`}>
          Details
        </Button>
        <a
          href={item.job.url}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto inline-flex items-center gap-1 text-sm text-primary underline"
        >
          View posting <ExternalLink className="size-3.5" aria-hidden />
          <span className="sr-only">(opens in a new tab)</span>
        </a>
      </div>
      <Sheet open={details} onOpenChange={setDetails} title={item.job.title} description={item.job.company.name} size="lg" footer={actions} headerExtra={<ScoreBadge score={item.matchScore} />}>
        {item.matchReason && <p className="mb-4 text-sm">{item.matchReason}</p>}
        <JobDetails job={item.job} />
        <div className="mt-6"><KnownPeoplePanel applicationId={item.id} company={item.job.company.name} /></div>
      </Sheet>
      <ConfirmDialog
        open={!!warning}
        onOpenChange={(o) => !o && setWarning(null)}
        title="Apply anyway?"
        description={warning ?? ''}
        confirmLabel="Apply anyway"
        tone="primary"
        loading={apply.isPending}
        onConfirm={() => apply.mutate(true)}
      />
    </Card>
  );
}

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

export default function JobsPage() {
  const [minScore, setMinScore] = useState(0);
  const [posted, setPosted] = useState<Posted>('any');
  const [where, setWhere] = useState<WhereFilter>('any');
  const [platform, setPlatform] = useState('');
  const [sort, setSort] = useState<'home' | 'best' | 'newest'>('home');
  const follows = useFollows();
  const q = useInfiniteQuery({
    queryKey: [...keys.jobs, minScore, posted, where, platform, sort],
    queryFn: ({ pageParam }) => api.jobs.feed({ minScore: minScore || undefined, postedWithin: posted === 'any' ? undefined : posted, platform: platform || undefined, ...WHERE_QUERY[where], sort, cursor: pageParam, limit: 20 }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
  });
  const freshness = useQuery({ queryKey: [...keys.jobs, 'freshness'], queryFn: api.jobs.freshness });
  const prefs = useQuery({ queryKey: keys.preferences, queryFn: api.preferences.get });
  const empty = emptyJobsMessage({ minScore, posted, where, follows: follows.data?.length ?? 0, roles: prefs.data?.roles?.length ?? 0 });
  const items = q.data?.pages.flatMap((p) => p.items) ?? [];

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
      <div className="mb-4 flex flex-wrap items-center gap-x-4 gap-y-2">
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
            {SOURCE_OPTIONS.map(([val, label]) => (
              <option key={val || 'all'} value={val}>{label}</option>
            ))}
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
          <ul className="space-y-3">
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
    </>
  );
}
