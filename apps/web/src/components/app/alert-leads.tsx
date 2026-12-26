'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ExternalLink } from 'lucide-react';
import { toast } from 'sonner';
import { api, type JobLead } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { LeadVisaBadge } from './who-can-apply';

const SOURCE: Record<string, string> = { linkedin: 'LinkedIn', indeed: 'Indeed' };

/** Jobs from the user's own alert emails. They open and apply to these themselves. */
export function AlertLeads() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.jobLeads, queryFn: api.jobLeads.list });
  const dismiss = useMutation({
    mutationFn: api.jobLeads.dismiss,
    onSuccess: (_, id) => {
      qc.setQueryData<JobLead[]>(keys.jobLeads, (old) => old?.filter((l) => l.id !== id));
      void qc.invalidateQueries({ queryKey: keys.linkedinDiscover });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const leads = q.data ?? [];
  if (!leads.length) return null;
  return (
    <section aria-labelledby="alert-leads" className="mt-10 border-t border-border pt-6">
      <h2 id="alert-leads" className="text-lg font-semibold">From your job alerts</h2>
      {q.isError && <p role="alert" className="mt-1 text-sm text-danger">{errorMessage(q.error)}</p>}
      <p className="mt-1 max-w-prose text-sm text-muted-foreground">Jobs in the alert emails you got in the last 7 days. Jobs in your country come first. If you asked for jobs abroad only with visa sponsorship, those with no known sponsor are left out. Open one to apply yourself.</p>
      <ul className="mt-3 divide-y divide-border">
        {leads.map((lead) => (
          <li key={lead.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 py-3">
            <div className="min-w-0 flex-1 basis-64">
              <a href={lead.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 font-medium text-primary underline">
                {lead.title} <ExternalLink className="size-3.5 shrink-0" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
              </a>
              <p className="text-sm text-muted-foreground">{[lead.company, lead.location].filter(Boolean).join(', ')}</p>
              <p className="mt-1 empty:hidden"><LeadVisaBadge visa={lead.visa} /></p>
            </div>
            <p className="text-sm text-muted-foreground">{SOURCE[lead.source]}, {timeAgo(lead.emailedAt)}</p>
            <Button variant="ghost" size="sm" aria-label={`Hide ${lead.title}`} disabled={dismiss.isPending} onClick={() => dismiss.mutate(lead.id)}>Hide</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
