'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { api, type JobSiteLead } from '@/lib/api';
import { breaksRule, errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/card';
import { LeadVisaBadge } from './who-can-apply';

type LeadJob = Omit<JobSiteLead, 'skills' | 'opensEmail'> & Partial<Pick<JobSiteLead, 'skills' | 'opensEmail'>>;

/** A job from an alert email. The user opens it, or lets the app apply where the company lists it on its own job board. */
export function LeadRow({ job, site }: { job: LeadJob; site: string }) {
  const qc = useQueryClient();
  const refresh = () => {
    for (const queryKey of [keys.jobSites, keys.linkedinDiscover, keys.jobLeads, keys.applications, keys.jobs, keys.stats]) void qc.invalidateQueries({ queryKey });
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

  // Gone at once; the list itself follows.
  if (apply.isSuccess || applied.isSuccess || hide.isSuccess) return null;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <a href={job.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline">
          {job.title} <ExternalLink className="size-3.5 shrink-0" aria-hidden /><span className="sr-only">{job.opensEmail ? '(opens the email in Gmail)' : `(opens ${site} in a new tab)`}</span>
        </a>
        <p className="text-sm text-muted-foreground">{[job.company, job.location].filter(Boolean).join(', ')}</p>
        {!!job.skills?.length && <p className="text-sm text-muted-foreground">{job.skills.slice(0, 8).join(', ')}</p>}
        {job.companyPosting && (
          <p className="mt-1 text-sm">
            Also open on {job.company}’s own site:{' '}
            <a href={job.companyPosting.url} target="_blank" rel="noopener noreferrer" className="text-primary underline">
              {[job.companyPosting.title, job.companyPosting.location].filter(Boolean).join(', ')}<span className="sr-only"> (opens in a new tab)</span>
            </a>
          </p>
        )}
        <p className="mt-1 flex flex-wrap gap-1.5 empty:hidden">{job.matchesRole && <Badge tone="success">Matches your role</Badge>}<LeadVisaBadge visa={job.visa} /></p>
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
