'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { api, type LinkedInDiscover } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button, buttonVariants } from '@/components/ui/button';
import { Badge, ErrorState, Skeleton } from '@/components/ui/card';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const FIRST_SHOWN = 5;

function Jobs({ data }: { data: LinkedInDiscover }) {
  const [all, setAll] = useState(false);
  const qc = useQueryClient();
  const hide = useMutation({
    mutationFn: api.jobLeads.dismiss,
    onSuccess: (_, id) => {
      qc.setQueryData<LinkedInDiscover>(keys.linkedinDiscover, (old) => old && { ...old, jobs: old.jobs.filter((j) => j.id !== id) });
      void qc.invalidateQueries({ queryKey: keys.jobLeads });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div>
      {data.jobs.length ? (
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">Best fit first, from the alert emails you got in the last 7 days. Jobs you already applied to are left out.</p>
      ) : (
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          None in the last 7 days. Turn on job alerts on LinkedIn, and connect the inbox they go to in <Link href="/connections#email" className="text-primary underline">Settings</Link>. New jobs then show up here.
        </p>
      )}
      <ul className="mt-3 divide-y divide-border">
        {(all ? data.jobs : data.jobs.slice(0, FIRST_SHOWN)).map((job) => (
          <li key={job.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
            <div className="min-w-0 flex-1 basis-64">
              <a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline">
                {job.title} <ExternalLink className="size-3.5 shrink-0" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
              </a>
              <p className="text-sm text-muted-foreground">{[job.company, job.location].filter(Boolean).join(', ')}</p>
              <p className="mt-1 flex flex-wrap gap-1.5 empty:hidden">
                {job.matchesRole && <Badge tone="success">Matches your role</Badge>}
                {job.visa === 'may_sponsor' && <Badge>Employer may sponsor a visa</Badge>}
                {job.visa === 'unknown' && <Badge tone="warning">Abroad, no visa sponsor known</Badge>}
              </p>
            </div>
            <p className="text-sm text-muted-foreground">{timeAgo(job.emailedAt)}</p>
            <Button variant="ghost" size="sm" aria-label={`Hide ${job.title}`} disabled={hide.isPending} onClick={() => hide.mutate(job.id)}>Hide</Button>
          </li>
        ))}
      </ul>
      {!all && data.jobs.length > FIRST_SHOWN && <Button variant="ghost" className="mt-1" onClick={() => setAll(true)}>Show all {data.jobs.length} jobs</Button>}
      {data.withoutVisa > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {data.withoutVisa} {plural(data.withoutVisa, 'job abroad is', 'jobs abroad are')} left out, because nothing shows that the employer sponsors a visa.
        </p>
      )}
    </div>
  );
}

/** One button for LinkedIn. The user opens the search and each job; the extension helps on the page and never submits. */
export function LinkedInDiscoverPanel({ onTurnOn }: { onTurnOn: () => void }) {
  const q = useQuery({ queryKey: keys.linkedinDiscover, queryFn: api.linkedin.discover });
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (q.isError || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const { easyApply, searchUrl } = q.data;
  const off = easyApply.code === 'off';
  return (
    <div className="space-y-6">
      <div className="space-y-2">
        {off ? (
          <Button size="lg" onClick={onTurnOn}>Discover and apply</Button>
        ) : (
          <a href={searchUrl} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: 'lg' })}>
            Discover and apply <ExternalLink className="size-4" aria-hidden /><span className="sr-only">(opens LinkedIn in a new tab)</span>
          </a>
        )}
        <p className="max-w-prose text-sm text-muted-foreground">
          {off
            ? 'Easy Apply is off. This takes you to its warning, where you can turn it on.'
            : 'Opens your LinkedIn search: your roles, the last 24 hours, Easy Apply only. Open a job, and the extension shows how well it fits and fills the form. You press Submit.'}
        </p>
        {!off && (
          <p role="status" className="text-sm text-muted-foreground">
            {easyApply.startedToday} of {easyApply.dailyLimit} forms used today. {easyApply.reason}
          </p>
        )}
      </div>
      <Jobs data={q.data} />
    </div>
  );
}
