'use client';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type InboxQuestionGroup } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Card } from '@/components/ui/card';
import { InboxQuestionForm } from './inbox-question-form';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function whoAsks(g: InboxQuestionGroup): string {
  const companies = [...new Set(g.jobs.map((j) => j.company))];
  const names = companies.length > 3 ? `${companies.slice(0, 3).join(', ')} and ${companies.length - 3} more` : companies.join(', ');
  return g.jobs.length === 1 ? `Asked by ${names}` : `Asked by ${plural(g.jobs.length, 'job')}: ${names}`;
}

/** Every question that stops an application, once. One answer goes to every job that asks it. */
export function WaitingQuestions() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.inboxQuestions, queryFn: api.inbox.questions });
  const save = useMutation({
    mutationFn: api.inbox.answerQuestions,
    onSuccess: (r) => {
      const n = r.resolvedApplicationIds.length;
      toast.success(n ? `Saved. ${plural(n, 'application')} can go on.` : 'Saved. We’ll use it on every form that asks this.');
      for (const queryKey of [keys.inbox, keys.applications, keys.stats, keys.personalAnswers]) void qc.invalidateQueries({ queryKey });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const groups = q.data ?? [];
  if (!groups.length) return null;
  const jobs = new Set(groups.flatMap((g) => g.jobs.map((j) => j.applicationId))).size;
  return (
    <Card className="mb-4 p-4">
      <h2 className="font-semibold">{plural(groups.length, 'question')} for {plural(jobs, 'application')}</h2>
      <p className="mb-4 mt-1 text-sm text-muted-foreground">Everything else on these forms is ready. Answer the ones you can: each answer goes to every job that asks it.</p>
      <InboxQuestionForm
        key={groups.map((g) => g.id).join()}
        questions={groups.map((g) => ({ ...g.question, required: false, note: whoAsks(g) }))}
        hideOptional
        submitting={save.isPending}
        onSubmit={async (answers) => { await save.mutateAsync(answers).catch(() => undefined); }}
      />
    </Card>
  );
}

/** Points to the answers page while applications wait on questions it can settle. */
export function AnswersNudge() {
  const q = useQuery({ queryKey: keys.personalAnswers, queryFn: api.personalAnswers.get });
  if (!q.data?.waiting) return null;
  return (
    <Card className="mb-4 flex flex-wrap items-center justify-between gap-3 bg-accent p-4 text-accent-foreground">
      <div className="min-w-0 flex-1 basis-64">
        <h2 className="font-semibold">Answer once to free {plural(q.data.waiting, 'application')}</h2>
        <p className="mt-1 text-sm">They ask about your work permit, legal or personal details. Save your answers and autopilot can go on with them.</p>
      </div>
      <Link href="/answers" className="inline-flex min-h-10 items-center rounded-lg bg-primary px-4 text-sm font-medium text-primary-foreground">Open the form</Link>
    </Card>
  );
}
