'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { api, optionalApi, type LinkedInDiscover } from '@/lib/api';
import { errorMessage, keys, useAutopilot } from '@/lib/queries';
import { Button, buttonVariants } from '@/components/ui/button';
import { Badge, ErrorState, Skeleton } from '@/components/ui/card';
import { LeadRow } from './lead-row';

const plural = (n: number, one: string, many: string) => (n === 1 ? one : many);

const FIRST_SHOWN = 5;

function Jobs({ data }: { data: LinkedInDiscover }) {
  const [all, setAll] = useState(false);
  // Jobs in the user's role that the app can apply to by itself go first.
  const first = (j: LinkedInDiscover['jobs'][number]) => Number(j.matchesRole && !!j.companyPosting);
  const jobs = [...data.jobs].sort((a, b) => first(b) - first(a));
  return (
    <div>
      <h3 className="font-semibold">From your LinkedIn alerts</h3>
      {jobs.length ? (
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">Best fit first, from the last 7 days. Open a job to apply. Where the company lists it on a job board we can use, “Apply for me” does it from here.</p>
      ) : (
        <p className="mt-1 max-w-prose text-sm text-muted-foreground">
          None in the last 7 days. Turn on job alerts on LinkedIn, and connect the inbox they go to in <Link href="/connections#email" className="text-primary underline">Settings</Link>. New jobs then show up here.
        </p>
      )}
      <ul className="mt-2 divide-y divide-border">
        {(all ? jobs : jobs.slice(0, FIRST_SHOWN)).map((job) => (
          <LeadRow
            key={job.id}
            job={job}
            site="LinkedIn"
            badges={
              <>
                {job.visa === 'may_sponsor' && <Badge>Employer may sponsor a visa</Badge>}
                {job.visa === 'unknown' && <Badge tone="warning">Abroad, no visa sponsor known</Badge>}
              </>
            }
          />
        ))}
      </ul>
      {!all && jobs.length > FIRST_SHOWN && <Button variant="ghost" className="mt-1" onClick={() => setAll(true)}>Show all {jobs.length} jobs</Button>}
      {data.withoutVisa > 0 && (
        <p className="mt-3 text-sm text-muted-foreground">
          {data.withoutVisa} {plural(data.withoutVisa, 'job abroad is', 'jobs abroad are')} left out, because nothing shows that the employer sponsors a visa.
        </p>
      )}
    </div>
  );
}

function State({ name, value, on, href }: { name: string; value: string; on: boolean; href: string }) {
  return (
    <div className="flex items-center gap-2">
      <dt className="text-sm text-muted-foreground">{name}</dt>
      <dd className="flex items-center gap-2">
        <Badge tone={on ? 'success' : 'warning'}>{value}</Badge>
        {!on && <Link href={href} aria-label={`Fix ${name}`} className="text-sm text-primary underline">Fix</Link>}
      </dd>
    </div>
  );
}

/** What applying from LinkedIn needs, and whether each is on. What we could not read is left out. */
function Switches({ easyApplyOn }: { easyApplyOn: boolean }) {
  const devices = useQuery({ queryKey: ['optional', 'extension'], queryFn: optionalApi.extension.devices, retry: false });
  const autopilot = useAutopilot();
  const linked = !!devices.data?.length;
  const seen = devices.data?.filter((d) => d.linkedinState).sort((a, b) => (b.linkedinCheckedAt ?? '').localeCompare(a.linkedinCheckedAt ?? ''))[0]?.linkedinState;
  return (
    <dl className="flex flex-wrap gap-x-6 gap-y-2">
      {devices.data && <State name="Extension" value={linked ? 'Linked' : 'Not linked'} on={linked} href="/connections#extension" />}
      {linked && <State name="LinkedIn" value={seen === 'signed_out' ? 'Signed out' : seen ? 'Connected' : 'Not connected'} on={!!seen && seen !== 'signed_out'} href="/connections#linkedin" />}
      <State name="Easy Apply" value={easyApplyOn ? 'On' : 'Off'} on={easyApplyOn} href="/linkedin?tab=easy-apply" />
      {autopilot.data && <State name="Autopilot" value={autopilot.data.paused ? 'Paused' : 'On'} on={!autopilot.data.paused} href="/settings" />}
    </dl>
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
      <Switches easyApplyOn={!off} />
      <div className="space-y-3">
        {off ? (
          <Button size="lg" onClick={onTurnOn}>Discover and apply</Button>
        ) : (
          <a href={searchUrl} target="_blank" rel="noopener noreferrer" className={buttonVariants({ size: 'lg' })}>
            Discover and apply <ExternalLink className="size-4" aria-hidden /><span className="sr-only">(opens LinkedIn in a new tab)</span>
          </a>
        )}
        {off ? (
          <p className="max-w-prose text-sm text-muted-foreground">Easy Apply is off. This takes you to its warning, where you can turn it on.</p>
        ) : (
          <ol className="max-w-prose list-decimal space-y-1 pl-5 text-sm">
            <li>The button opens your LinkedIn search: your roles, the last 24 hours, Easy Apply only. Open a job there.</li>
            <li>A QwikApply box in the bottom right corner shows how well it fits. Press “Fill this form”.</li>
            <li>Check the form and press Submit. “Fill next job” opens the next good one and fills it.</li>
          </ol>
        )}
        <p className="max-w-prose text-sm text-muted-foreground">
          We never press Submit on LinkedIn, because it bans that and could close your account. Autopilot applies by itself on company job boards instead.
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
