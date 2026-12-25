'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { api, type JobSite, type JobSiteLead } from '@/lib/api';
import { breaksRule, errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge, ErrorState, Skeleton } from '@/components/ui/card';
import { Tabs, tabIds } from '@/components/ui/tabs';
import { ProfileCheck } from './profile-check';

type Site = JobSite['site'];

export const SITES: { id: Site; label: string; rules: string }[] = [
  { id: 'instahyre', label: 'Instahyre', rules: 'Instahyre doesn’t allow apps on its site, so we can’t apply there or open your profile.' },
  { id: 'naukri', label: 'Naukri', rules: 'Naukri doesn’t allow apps or direct links to its pages, so we can’t apply there or open your profile.' },
  { id: 'foundit', label: 'Foundit', rules: 'Foundit doesn’t allow apps to copy its pages or link straight to them, so we can’t open your profile there, and you send each application yourself.' },
];
export const toJobSite = (v: string | null): Site => SITES.find((s) => s.id === v)?.id ?? 'instahyre';

const FIRST_SHOWN = 10;

function Lead({ job, site }: { job: JobSiteLead; site: string }) {
  const qc = useQueryClient();
  const refresh = () => {
    for (const queryKey of [keys.jobSites, keys.applications, keys.jobs, keys.stats]) void qc.invalidateQueries({ queryKey });
  };
  const apply = useMutation({
    mutationFn: async (anyway: boolean) => api.jobs.apply((await api.jobSites.companyPosting(job.id)).applicationId, anyway),
    onSuccess: () => { toast.success(`Applying on ${job.company}’s own site.`); refresh(); },
    onError: (e) => {
      if (breaksRule(e)) toast.warning(errorMessage(e), { duration: 15_000, action: { label: 'Apply anyway', onClick: () => apply.mutate(true) } });
      else toast.error(errorMessage(e));
    },
  });
  const applied = useMutation({
    mutationFn: () => api.jobSites.applied(job.id),
    onSuccess: () => { toast.success('Added to your applications.'); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const hide = useMutation({ mutationFn: () => api.jobLeads.dismiss(job.id), onSuccess: refresh, onError: (e) => toast.error(errorMessage(e)) });
  const busy = apply.isPending || applied.isPending || hide.isPending;

  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline">
          {job.title} <ExternalLink className="size-3.5 shrink-0" aria-hidden /><span className="sr-only">{job.opensEmail ? '(opens the email in Gmail)' : `(opens ${site} in a new tab)`}</span>
        </a>
        <p className="text-sm text-muted-foreground">{[job.company, job.location].filter(Boolean).join(', ')}</p>
        {!!job.skills.length && <p className="text-sm text-muted-foreground">{job.skills.slice(0, 8).join(', ')}</p>}
        {job.companyPosting && (
          <p className="mt-1 text-sm">
            Also open on {job.company}’s own site:{' '}
            <a href={job.companyPosting.url} target="_blank" rel="noopener noreferrer" className="text-primary underline">
              {[job.companyPosting.title, job.companyPosting.location].filter(Boolean).join(', ')}<span className="sr-only"> (opens in a new tab)</span>
            </a>
          </p>
        )}
        {job.matchesRole && <p className="mt-1"><Badge tone="success">Matches your role</Badge></p>}
      </div>
      <p className="text-sm text-muted-foreground">{timeAgo(job.emailedAt)}</p>
      <div className="flex flex-wrap gap-1">
        {job.companyPosting && <Button size="sm" aria-label={`Apply for me: ${job.title}`} loading={apply.isPending} disabled={busy} onClick={() => apply.mutate(false)}>Apply for me</Button>}
        {job.company && <Button variant="outline" size="sm" aria-label={`I applied: ${job.title}`} loading={applied.isPending} disabled={busy} onClick={() => applied.mutate()}>I applied</Button>}
        <Button variant="ghost" size="sm" aria-label={`Hide ${job.title}`} disabled={busy} onClick={() => hide.mutate()}>Hide</Button>
      </div>
    </li>
  );
}

function Jobs({ site, label }: { site: Site; label: string }) {
  const [all, setAll] = useState(false);
  const q = useQuery({ queryKey: keys.jobSites, queryFn: api.jobSites.get });
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (q.isError || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const jobs = q.data.sites.find((s) => s.site === site)?.jobs ?? [];
  if (!q.data.mailConnected) {
    return <p className="max-w-prose text-sm"><Link href="/connections#email" className="font-medium text-primary underline">Connect the Gmail</Link> that {label} writes to, and the jobs it sends you show up here.</p>;
  }
  if (!jobs.length) return <p className="max-w-prose text-sm text-muted-foreground">Nothing left from the last two weeks. If {label} isn’t emailing you jobs, turn on its job alerts. We look for new ones every hour.</p>;
  return (
    <>
      <p className="max-w-prose text-sm text-muted-foreground">
        Best fit first, from the emails {label} sent you in the last two weeks. {jobs.some((j) => j.opensEmail) ? 'A title opens the email, where you press Apply.' : 'A title opens the job, where you press Apply.'}
      </p>
      <ul className="mt-2 divide-y divide-border">
        {(all ? jobs : jobs.slice(0, FIRST_SHOWN)).map((job) => <Lead key={job.id} job={job} site={label} />)}
      </ul>
      {!all && jobs.length > FIRST_SHOWN && <Button variant="ghost" onClick={() => setAll(true)}>Show all {jobs.length} jobs</Button>}
    </>
  );
}

/** Instahyre, Naukri and Foundit. Nothing here opens those sites: jobs come from their emails, profiles from the user. */
export function JobSitesView({ site, onSite }: { site: Site; onSite: (site: Site) => void }) {
  const { label, rules } = SITES.find((s) => s.id === site)!;
  const ids = tabIds('job-sites', site);
  return (
    <>
      <Tabs label="Job sites" idPrefix="job-sites" tabs={SITES} value={site} onChange={(id) => onSite(toJobSite(id))} className="mb-5" />
      <div role="tabpanel" id={ids.panel} aria-labelledby={ids.tab} key={site} className="space-y-8">
        <p className="max-w-prose text-sm">{rules} When a company also lists the job on its own site, “Apply for me” sends the application there. We look for those listings every hour.</p>
        <section aria-labelledby={`${site}-jobs`}>
          <h2 id={`${site}-jobs`} className="mb-1 text-lg font-semibold">Jobs {label} sent you</h2>
          <Jobs site={site} label={label} />
        </section>
        <section aria-labelledby={`${site}-profile`} className="border-t border-border pt-8">
          <h2 id={`${site}-profile`} className="mb-3 text-lg font-semibold">Check your profile</h2>
          <ProfileCheck site={site} />
        </section>
      </div>
    </>
  );
}
