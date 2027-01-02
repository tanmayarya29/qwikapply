'use client';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type ApplyManyResult, type FeedItem } from '@/lib/api';
import { appliesAtSource } from '@/lib/application-view';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { ConfirmDialog } from './confirm-dialog';

const MAX = 100;
const jobs = (n: number) => `${n} ${n === 1 ? 'job' : 'jobs'}`;

/** Apply to every job on screen. Jobs that break the visa or one-per-company rule are left out, listed, and can be added. */
export function ApplyMany({ items }: { items: FeedItem[] }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  // Names are kept from when the button was pressed: started jobs leave the list.
  const [left, setLeft] = useState<{ title: string; company: string; out: ApplyManyResult['leftOut'][number] }[]>([]);
  const ready = items.filter((i) => !appliesAtSource(i.job.platform)).slice(0, MAX);

  const send = useMutation({
    mutationFn: ({ ids, anyway }: { ids: string[]; anyway: boolean }) => api.jobs.applyMany(ids, anyway),
    onSuccess: (r) => {
      setAsking(false);
      setLeft(r.leftOut.flatMap((out) => {
        const item = items.find((i) => i.id === out.applicationId);
        return item ? [{ title: item.job.title, company: item.job.company.name, out }] : [];
      }));
      if (r.started) toast.success(`Applying to ${jobs(r.started)}. We’ll tell you if we need anything.`);
      if (r.failed) toast.error(`${jobs(r.failed)} could not be started. They may already be on their way.`);
      for (const queryKey of [keys.jobs, keys.applications, keys.inbox, keys.stats]) void qc.invalidateQueries({ queryKey });
    },
    onError: (e) => { setAsking(false); toast.error(errorMessage(e)); },
  });

  return (
    <>
      {ready.length > 1 && (
        <div className="mb-4">
          <Button variant="outline" onClick={() => setAsking(true)}>Apply to the {ready.length} we can send for you</Button>
        </div>
      )}
      {left.length > 0 && (
        <Card role="region" aria-label="Jobs left out" className="mb-4 p-4">
          <p role="status" className="text-sm font-medium">{jobs(left.length)} left out because of your rules</p>
          <ul className="mt-2 max-h-72 divide-y divide-border overflow-y-auto">
            {left.map(({ title, company, out }) => (
              <li key={out.applicationId} className="py-2 text-sm">
                <p className="font-medium">{title} at {company}</p>
                <p className="text-muted-foreground">{out.message}</p>
              </li>
            ))}
          </ul>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" loading={send.isPending} onClick={() => send.mutate({ ids: left.map((l) => l.out.applicationId), anyway: true })}>
              Apply to {left.length === 1 ? 'this one' : `these ${left.length}`} too
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setLeft([])}>Leave them out</Button>
          </div>
        </Card>
      )}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={`Apply to ${jobs(ready.length)}?`}
        description="This follows your autopilot rules, such as one application per company and a visa sponsor for jobs abroad. You see what was left out and can still add it."
        confirmLabel="Apply"
        tone="primary"
        loading={send.isPending}
        onConfirm={() => send.mutate({ ids: ready.map((i) => i.id), anyway: false })}
      />
    </>
  );
}
