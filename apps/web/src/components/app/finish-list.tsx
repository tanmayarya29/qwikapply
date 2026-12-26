'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ExternalLink } from 'lucide-react';
import { api, type InboxItem } from '@/lib/api';
import { shortLocation } from '@/lib/application-view';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { WhoCanApplyBadges } from './who-can-apply';

/** Forms the user sends in their own browser: nothing for us to retry, so they sit together as a short list. */
export const isYoursToFinish = (i: Pick<InboxItem, 'kind' | 'payload'>) =>
  i.kind === 'login' && ['user_only_questions', 'site_not_allowed'].includes(String(i.payload?.reason));

function FinishRow({ item }: { item: InboxItem }) {
  const qc = useQueryClient();
  const done = (message: string) => {
    toast.success(message);
    for (const queryKey of [keys.inbox, keys.applications, keys.stats]) void qc.invalidateQueries({ queryKey });
  };
  const applied = useMutation({
    mutationFn: async () => {
      if (item.applicationId) await api.applications.setStatus(item.applicationId, 'submitted');
      await api.inbox.dismiss(item.id);
    },
    onSuccess: () => done('Marked as applied.'),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const dismiss = useMutation({
    mutationFn: () => api.inbox.dismiss(item.id),
    onSuccess: () => done('Dismissed.'),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const p = item.payload ?? {};
  const job = item.application?.job;
  const url = (typeof p.url === 'string' && p.url) || job?.url;
  const questions = p.onlyYou ?? [];
  const busy = applied.isPending || dismiss.isPending;
  const name = job ? `${job.title} at ${job.company.name}` : item.title;
  return (
    <li className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 py-3">
      <div className="min-w-0 flex-1 basis-64">
        <h3 className="text-sm font-semibold leading-snug">{job?.title ?? item.title}</h3>
        {job && <p className="text-sm text-muted-foreground">{[job.company.name, job.location && shortLocation(job.location)].filter(Boolean).join(' · ')}</p>}
        {job && <p className="mt-1 flex flex-wrap gap-2 empty:hidden"><WhoCanApplyBadges job={job} /></p>}
        {questions.length > 0 && (
          <details className="mt-1 text-sm">
            <summary className="cursor-pointer text-muted-foreground">{questions.length === 1 ? '1 question only you answer' : `${questions.length} questions only you answer`}</summary>
            <ul className="mt-1 list-disc space-y-1 pl-5">{questions.map((q) => <li key={q}>{q}</li>)}</ul>
          </details>
        )}
      </div>
      <div className="flex flex-wrap items-center gap-1">
        {url && (
          <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-9 items-center gap-1 rounded-lg px-3 text-sm font-medium text-primary underline">
            Open <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">{name} (opens in a new tab)</span>
          </a>
        )}
        <Button variant="outline" size="sm" aria-label={`I’ve applied: ${name}`} onClick={() => applied.mutate()} loading={applied.isPending} disabled={busy}>I’ve applied</Button>
        <Button variant="ghost" size="sm" aria-label={`Dismiss ${name}`} onClick={() => dismiss.mutate()} loading={dismiss.isPending} disabled={busy}>Dismiss</Button>
      </div>
    </li>
  );
}

export function FinishList({ items }: { items: InboxItem[] }) {
  return (
    <Card className="p-4">
      <h2 className="font-semibold">Yours to finish</h2>
      <p className="mt-1 text-sm text-muted-foreground">
        Open a job and the QwikApply extension fills what it knows. To have it start by itself, press “Fill these when I open them” in the extension once. You answer the rest and send it.
      </p>
      <ul className="mt-2 divide-y divide-border">{items.map((i) => <FinishRow key={i.id} item={i} />)}</ul>
    </Card>
  );
}
