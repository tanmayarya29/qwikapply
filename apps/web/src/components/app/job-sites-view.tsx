'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api, type JobSite } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/ui/card';
import { Tabs, tabIds } from '@/components/ui/tabs';
import { LeadRow } from './lead-row';
import { OwnProfile } from './own-profile';
import { ProfileCheck } from './profile-check';
import { SiteApply, useSiteApply } from './site-apply';

type Site = JobSite['site'];

export const SITES: { id: Site; label: string; rules: string }[] = [
  { id: 'instahyre', label: 'Instahyre', rules: 'Instahyre doesn’t allow apps on its site, so we can’t apply there or open your profile.' },
  { id: 'naukri', label: 'Naukri', rules: 'Naukri doesn’t allow apps or direct links to its pages, so we can’t apply there or open your profile.' },
  { id: 'foundit', label: 'Foundit', rules: 'Foundit doesn’t allow apps to copy its pages or link straight to them, so we can’t open your profile there, and you send each application yourself.' },
];
export const toJobSite = (v: string | null): Site => SITES.find((s) => s.id === v)?.id ?? 'instahyre';

const FIRST_SHOWN = 10;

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
        {(all ? jobs : jobs.slice(0, FIRST_SHOWN)).map((job) => <LeadRow key={job.id} job={job} site={label} />)}
      </ul>
      {!all && jobs.length > FIRST_SHOWN && <Button variant="ghost" onClick={() => setAll(true)}>Show all {jobs.length} jobs</Button>}
    </>
  );
}

/**
 * Instahyre, Naukri and Foundit. Jobs come from their emails and profiles from the user, except on an account that may
 * use a site through the browser extension.
 */
export function JobSitesView({ site, onSite }: { site: Site; onSite: (site: Site) => void }) {
  const { label, rules } = SITES.find((s) => s.id === site)!;
  const own = useSiteApply(site);
  const ids = tabIds('job-sites', site);
  return (
    <>
      <Tabs label="Job sites" idPrefix="job-sites" tabs={SITES} value={site} onChange={(id) => onSite(toJobSite(id))} className="mb-5" />
      <div role="tabpanel" id={ids.panel} aria-labelledby={ids.tab} key={site} className="space-y-8">
        <p className="max-w-prose text-sm">{!own && `${rules} `}When a company also lists the job on its own site, “Apply for me” sends the application there. We look for those listings every hour.</p>
        {own && <SiteApply status={own} label={label} />}
        <section aria-labelledby={`${site}-jobs`}>
          <h2 id={`${site}-jobs`} className="mb-1 text-lg font-semibold">Jobs {label} sent you</h2>
          <Jobs site={site} label={label} />
        </section>
        <section aria-labelledby={`${site}-profile`} className="border-t border-border pt-8">
          <h2 id={`${site}-profile`} className="mb-3 text-lg font-semibold">Check your profile</h2>
          {own && <div className="mb-6"><OwnProfile site={site} name={label} /></div>}
          <ProfileCheck site={site} />
        </section>
      </div>
    </>
  );
}
