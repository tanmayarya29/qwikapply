'use client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check, ExternalLink, ShieldAlert, X } from 'lucide-react';
import { api, type InboxItem, type PreviewRow } from '@/lib/api';
import { shortLocation } from '@/lib/application-view';
import { errorMessage, keys } from '@/lib/queries';
import { plainFailureReason } from '@/lib/status';
import { cn, timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Badge, Card } from '@/components/ui/card';
import { ScoreBadge } from './score-badge';
import { WhoCanApplyBadges } from './who-can-apply';
import { InboxQuestionForm } from './inbox-question-form';

export function PreviewTable({ rows }: { rows: PreviewRow[] }) {
  return (
    <div className="overflow-hidden rounded-lg border border-border">
      <table className="w-full text-sm">
        <caption className="sr-only">Exactly what will be sent</caption>
        <tbody className="divide-y divide-border">
          {rows.map((r, i) => (
            <tr key={`${r.label}-${i}`} className="align-top">
              <th scope="row" className="w-2/5 bg-muted/60 px-3 py-2 text-left font-medium">
                {r.label}
                {r.required && (
                  <>
                    <span aria-hidden className="text-danger"> *</span>
                    <span className="sr-only"> (required)</span>
                  </>
                )}
              </th>
              <td className="break-words px-3 py-2">{r.value || <span className="text-muted-foreground">(left blank)</span>}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

const KIND_LABEL: Record<string, string> = {
  question: 'Question', approval: 'Approve', login: 'Sign-in needed', captcha: 'Quick check', info: 'FYI',
};

export function InboxItemCard({ item }: { item: InboxItem }) {
  const qc = useQueryClient();
  const refresh = () => {
    qc.invalidateQueries({ queryKey: keys.inbox });
    qc.invalidateQueries({ queryKey: keys.applications });
    qc.invalidateQueries({ queryKey: keys.stats });
  };
  const answer = useMutation({
    mutationFn: (body: { answers?: Record<string, string>; approved?: boolean }) => api.inbox.answer(item.id, body),
    onSuccess: (_d, vars) => {
      if (vars.answers) toast.success('Saved. We’ll reuse this next time.');
      else if (vars.approved === true) toast.success('Approved. We’re sending it now.');
      else if (vars.approved === false) toast('Okay, we won’t send this one.');
      else toast.success('Thanks. We’ll pick this back up.');
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const dismiss = useMutation({
    mutationFn: () => api.inbox.dismiss(item.id),
    onSuccess: () => {
      toast('Dismissed.');
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const applied = useMutation({
    mutationFn: async () => {
      if (item.applicationId) await api.applications.setStatus(item.applicationId, 'submitted');
      await api.inbox.dismiss(item.id);
    },
    onSuccess: () => {
      toast.success('Marked as applied.');
      refresh();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const p = item.payload ?? {};
  // The form has questions only the user may answer, so there is nothing for us to retry.
  const finishYourself = item.kind === 'login' && ['user_only_questions', 'site_not_allowed'].includes(String(p.reason));
  const job = item.application?.job;
  const url = (typeof p.url === 'string' && p.url) || job?.url;
  const preview = Array.isArray(p.preview) ? p.preview : undefined;
  const isDryRun = item.kind === 'info' && !!preview;
  const score = p.matchScore ?? item.application?.matchScore;
  const reason = p.matchReason ?? item.application?.matchReason;
  // A short check on the site: one row with its buttons, since there can be many.
  const row = (item.kind === 'login' && !finishYourself) || item.kind === 'captcha';
  const busy = answer.isPending || dismiss.isPending || applied.isPending;

  const jobLink = url && (
    <a href={url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline">
      Open the job page <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
    </a>
  );

  return (
    <Card className="p-4">
      <article aria-label={item.title} className={cn(row && 'md:flex md:items-center md:justify-between md:gap-6')}>
        <header className="mb-3 flex flex-wrap items-start justify-between gap-2 md:last:mb-0">
          <div className="min-w-0">
            <div className="mb-1 flex items-center gap-2">
              <Badge tone={item.kind === 'info' ? 'neutral' : 'warning'}>{isDryRun ? 'Test run' : finishYourself ? 'Yours to finish' : KIND_LABEL[item.kind] ?? 'Needs you'}</Badge>
              <time dateTime={item.createdAt} className="text-xs text-muted-foreground">{timeAgo(item.createdAt)}</time>
            </div>
            <h2 className="font-semibold leading-snug">{row && job ? job.title : item.title}</h2>
            {job && <p className="text-sm text-muted-foreground">{[!row && job.title, job.company.name, job.location && shortLocation(job.location)].filter(Boolean).join(' · ')}</p>}
            {job && <p className="mt-1 flex flex-wrap gap-2 empty:hidden"><WhoCanApplyBadges job={job} /></p>}
          </div>
        </header>

        {item.kind === 'question' && (
          <>
            <p className="mb-3 text-sm text-muted-foreground">Answer once and we’ll reuse it for similar questions.</p>
            <InboxQuestionForm
              questions={p.questions ?? []}
              submitting={answer.isPending}
              onSubmit={async (answers) => { await answer.mutateAsync({ answers }).catch(() => undefined); }}
            />
          </>
        )}

        {item.kind === 'approval' && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              <ScoreBadge score={score} />
              {reason && <span className="text-sm">{reason}</span>}
            </div>
            {preview?.length ? (
              <>
                <p className="text-sm text-muted-foreground">This is exactly what will be sent:</p>
                <PreviewTable rows={preview} />
              </>
            ) : (
              <p className="text-sm text-muted-foreground">We’ll send your resume and saved answers.</p>
            )}
            <div className="flex flex-wrap gap-2">
              <Button onClick={() => answer.mutate({ approved: true })} loading={answer.isPending && answer.variables?.approved === true} disabled={busy}>
                <Check className="size-4" aria-hidden /> Approve
              </Button>
              <Button variant="outline" onClick={() => answer.mutate({ approved: false })} loading={answer.isPending && answer.variables?.approved === false} disabled={busy}>
                <X className="size-4" aria-hidden /> Reject
              </Button>
              {jobLink}
            </div>
          </div>
        )}

        {isDryRun && (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">
              {(typeof p.message === 'string' && p.message) || 'Test run: nothing was sent. This is what we would have submitted.'}
            </p>
            <PreviewTable rows={preview!} />
            <Button variant="outline" size="sm" onClick={() => dismiss.mutate()} loading={dismiss.isPending}>Got it</Button>
          </div>
        )}

        {item.kind === 'info' && !isDryRun && (
          <div className="space-y-3">
            {(p.message || p.reason) && <p className="text-sm">{p.message ? String(p.message) : plainFailureReason(String(p.reason))}</p>}
            <div className="flex flex-wrap items-center gap-3">
              <Button variant="outline" size="sm" onClick={() => dismiss.mutate()} loading={dismiss.isPending}>Dismiss</Button>
              {jobLink}
            </div>
          </div>
        )}

        {finishYourself && (
          <div className="space-y-3">
            <p className="text-sm">{p.message}</p>
            {!!p.onlyYou?.length && (
              <ul className="list-disc space-y-1 pl-5 text-sm">
                {p.onlyYou.map((q) => <li key={q}>{q}</li>)}
              </ul>
            )}
            <div className="flex flex-wrap items-center gap-2">
              {jobLink}
              <Button size="sm" onClick={() => applied.mutate()} loading={applied.isPending} disabled={busy}>I’ve applied</Button>
              <Button variant="ghost" size="sm" onClick={() => dismiss.mutate()} loading={dismiss.isPending} disabled={busy}>Dismiss</Button>
            </div>
          </div>
        )}

        {row && (
          <div className="space-y-2 md:w-1/2 md:shrink-0">
            <p className="flex items-start gap-2 text-sm">
              <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warning" aria-hidden />
              {(typeof p.message === 'string' && p.message) ||
                (item.kind === 'login'
                  ? 'This company’s site wants you to sign in before applying.'
                  : 'The company’s site asked for a quick human check.')}
            </p>
            <div className="flex flex-wrap items-center gap-2">
              {jobLink}
              <Button size="sm" onClick={() => answer.mutate({})} loading={answer.isPending} disabled={busy}>
                I’ve done it, try again
              </Button>
              <Button variant="ghost" size="sm" onClick={() => dismiss.mutate()} loading={dismiss.isPending} disabled={busy}>Dismiss</Button>
            </div>
          </div>
        )}
      </article>
    </Card>
  );
}
