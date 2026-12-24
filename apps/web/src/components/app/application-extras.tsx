'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Copy, Mail, RefreshCw, Sparkles } from 'lucide-react';
import { toast } from 'sonner';
import { api, ApiError, type ManualStatus } from '@/lib/api';
import { buildMailto } from '@/lib/follow-up';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Skeleton } from '@/components/ui/card';
import { Select } from '@/components/ui/form';

const isMissing = (e: unknown) => e instanceof ApiError && (e.status === 404 || e.status === 501);

function ComingSoon({ what }: { what: string }) {
  return <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">{what} is coming soon.</p>;
}

export function InterviewPrepPanel({ id }: { id: string }) {
  const qc = useQueryClient();
  const key = [...keys.applications, id, 'prep'];
  const q = useQuery({ queryKey: key, queryFn: () => api.applications.interviewPrep.get(id), retry: false });
  const gen = useMutation({
    mutationFn: (refresh: boolean) => api.applications.interviewPrep.generate(id, refresh),
    onSuccess: (d) => qc.setQueryData(key, d),
    onError: (e) => { if (!isMissing(e)) toast.error(errorMessage(e)); },
  });
  const [open, setOpen] = useState<number | null>(null);

  if (gen.isError && isMissing(gen.error)) return <ComingSoon what="Interview prep" />;
  const data = q.data;
  if (q.isLoading) return <Skeleton className="h-24" />;
  if (!data) {
    if (q.isError && !isMissing(q.error)) return <p role="alert" className="text-sm text-danger">{errorMessage(q.error)}</p>;
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">Get likely questions, topics to brush up on and notes about the company.</p>
        <Button onClick={() => gen.mutate(false)} loading={gen.isPending}>
          <Sparkles className="size-4" aria-hidden />{gen.isPending ? 'Preparing…' : 'Generate interview prep'}
        </Button>
        {gen.isPending && <p role="status" className="text-sm text-muted-foreground">This can take up to 20 seconds.</p>}
      </div>
    );
  }
  return (
    <div className="space-y-5">
      <div>
        <h3 className="mb-2 text-sm font-semibold">Likely questions</h3>
        <ul className="space-y-2">
          {data.questions.map((qn, i) => (
            <li key={i} className="rounded-lg border border-border">
              <button
                type="button"
                aria-expanded={open === i}
                aria-controls={`prep-${i}`}
                onClick={() => setOpen(open === i ? null : i)}
                className="flex min-h-11 w-full items-center justify-between gap-2 px-3 py-2 text-left text-sm font-medium"
              >
                {qn.question}
                <ChevronDown className={`size-4 shrink-0 transition-transform ${open === i ? 'rotate-180' : ''}`} aria-hidden />
              </button>
              {open === i && (
                <div id={`prep-${i}`} className="space-y-2 border-t border-border px-3 py-3 text-sm">
                  <p><span className="font-medium">Why they ask: </span>{qn.why}</p>
                  <p><span className="font-medium">How to answer: </span>{qn.answerOutline}</p>
                </div>
              )}
            </li>
          ))}
        </ul>
      </div>
      {data.topicsToReview.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">Topics to review</h3>
          <ul className="flex flex-wrap gap-2">{data.topicsToReview.map((t) => <li key={t} className="rounded-full bg-accent px-3 py-1 text-xs text-accent-foreground">{t}</li>)}</ul>
        </div>
      )}
      {data.companyNotes.length > 0 && (
        <div>
          <h3 className="mb-2 text-sm font-semibold">About the company</h3>
          <ul className="list-disc space-y-1 pl-5 text-sm">{data.companyNotes.map((n) => <li key={n}>{n}</li>)}</ul>
        </div>
      )}
      <div className="flex items-center justify-between gap-2">
        <p className="text-xs text-muted-foreground">Generated {new Date(data.generatedAt).toLocaleDateString()}</p>
        <Button variant="outline" size="sm" onClick={() => gen.mutate(true)} loading={gen.isPending}>
          <RefreshCw className="size-4" aria-hidden />Regenerate
        </Button>
      </div>
      {gen.isPending && <p role="status" className="text-sm text-muted-foreground">This can take up to 20 seconds.</p>}
    </div>
  );
}

export function FollowUpPanel({ id, applied }: { id: string; applied: boolean }) {
  const qc = useQueryClient();
  const key = [...keys.applications, id, 'follow-up'];
  const q = useQuery({ queryKey: key, queryFn: () => api.applications.followUp.get(id), retry: false });
  const gen = useMutation({
    mutationFn: (refresh: boolean) => api.applications.followUp.generate(id, refresh),
    onSuccess: (d) => qc.setQueryData(key, d),
    onError: (e) => { if (!isMissing(e)) toast.error(errorMessage(e)); },
  });

  if (gen.isError && isMissing(gen.error)) return <ComingSoon what="Follow-up drafts" />;
  if (q.isLoading) return <Skeleton className="h-24" />;
  const d = q.data;
  if (!d) {
    if (q.isError && !isMissing(q.error)) return <p role="alert" className="text-sm text-danger">{errorMessage(q.error)}</p>;
    if (!applied) return <p className="text-sm text-muted-foreground">A follow-up note becomes available once this application has been sent.</p>;
    return (
      <div className="space-y-3">
        <p className="text-sm text-muted-foreground">We’ll draft a short, polite follow-up you can send yourself.</p>
        <Button onClick={() => gen.mutate(false)} loading={gen.isPending}>Draft a follow-up</Button>
      </div>
    );
  }
  async function copy() {
    try {
      await navigator.clipboard.writeText(`Subject: ${d!.subject}\n\n${d!.body}`);
      toast.success('Copied.');
    } catch {
      toast.error('Couldn’t copy. Select the text and copy it instead.');
    }
  }
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border p-3 text-sm">
        <p className="font-medium">{d.subject}</p>
        <p className="mt-2 whitespace-pre-wrap">{d.body}</p>
      </div>
      <p className="text-sm text-muted-foreground">
        Best sent after <time dateTime={d.sendAfter}>{new Date(d.sendAfter).toLocaleDateString(undefined, { dateStyle: 'medium' })}</time>. We never send email for you.
      </p>
      <div className="flex flex-wrap gap-2">
        <Button variant="outline" onClick={copy}><Copy className="size-4" aria-hidden />Copy</Button>
        <a href={buildMailto(d.subject, d.body)} className="inline-flex min-h-10 items-center justify-center gap-2 rounded-lg border border-input bg-card px-4 text-sm font-medium hover:bg-muted">
          <Mail className="size-4" aria-hidden />Open in email app
        </a>
        <Button variant="ghost" onClick={() => gen.mutate(true)} loading={gen.isPending}><RefreshCw className="size-4" aria-hidden />Redraft</Button>
      </div>
    </div>
  );
}

const STATUS_OPTIONS: { value: ManualStatus; label: string }[] = [
  { value: 'interviewing', label: 'Interviewing' },
  { value: 'offered', label: 'Offer' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'withdrawn', label: 'Withdrawn' },
];

export function StatusControl({ id, current }: { id: string; current: string }) {
  const qc = useQueryClient();
  const [value, setValue] = useState<string>(STATUS_OPTIONS.some((o) => o.value === current) ? current : '');
  const m = useMutation({
    mutationFn: (s: ManualStatus) => api.applications.setStatus(id, s),
    onSuccess: () => { toast.success('Status updated.'); qc.invalidateQueries({ queryKey: keys.applications }); qc.invalidateQueries({ queryKey: keys.stats }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="flex flex-wrap items-end gap-2">
      <div className="min-w-40 flex-1">
        <label htmlFor="status-update" className="mb-1 block text-sm font-semibold">Update status</label>
        <Select id="status-update" value={value} onChange={(e) => setValue(e.target.value)}>
          <option value="" disabled>Choose…</option>
          {STATUS_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
        </Select>
      </div>
      <Button variant="outline" disabled={!value || value === current} loading={m.isPending} onClick={() => m.mutate(value as ManualStatus)}>Save</Button>
    </div>
  );
}
