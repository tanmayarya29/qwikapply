'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { ErrorState, Skeleton } from '@/components/ui/card';
import { SITES } from './job-sites-view';
import { Section } from './optional-sections';
import { signInText, useSiteApply } from './site-apply';

function InBrowser({ site, label }: { site: string; label: string }) {
  const own = useSiteApply(site);
  return own ? <span className="block text-sm text-muted-foreground">{signInText(own, label)} Applying there is {own.enabled ? 'on' : 'off'}.</span> : null;
}

/** These sites offer no sign-in for apps, so what connects them is the job emails they send and, where allowed, the user's own browser. */
export function JobSitesConnection() {
  const q = useQuery({ queryKey: keys.jobSites, queryFn: api.jobSites.get });
  return (
    <Section id="job-sites" title="Instahyre, Naukri and Foundit" description="We read the job emails these sites send to your Gmail. You sign in on the sites yourself, and we never ask for those passwords.">
      {q.isLoading ? <Skeleton className="h-28" /> : q.isError || !q.data ? <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} /> : (
        <ul className="divide-y divide-border">
          {SITES.map(({ id, label }) => {
            const jobs = q.data.sites.find((s) => s.site === id)?.jobs ?? [];
            const latest = jobs.map((j) => j.emailedAt).sort().at(-1);
            return (
              <li key={id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
                <p className="min-w-0 flex-1 basis-64">
                  <span className="font-medium">{label}</span>
                  <span className="block text-sm text-muted-foreground">
                    {!q.data.mailConnected ? <>Waiting for your Gmail. <Link href="#email" className="text-primary underline">Connect it</Link></>
                      : latest ? `Connected by email. ${jobs.length} ${jobs.length === 1 ? 'job' : 'jobs'} to look at, the latest from ${timeAgo(latest)}.`
                      : `No jobs to look at from the last two weeks. If this stays empty, turn on job alerts on ${label}.`}
                  </span>
                  <InBrowser site={id} label={label} />
                </p>
                <Link href={id === 'instahyre' ? '/job-sites' : `/job-sites?site=${id}`} aria-label={`Jobs and profile check for ${label}`} className="text-sm font-medium text-primary underline">Jobs and profile check</Link>
              </li>
            );
          })}
        </ul>
      )}
    </Section>
  );
}
