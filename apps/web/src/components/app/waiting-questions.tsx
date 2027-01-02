'use client';
import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Check } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type InboxQuestionGroup } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Card } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { choicesOf, QuestionInput } from './question-input';

const plural = (n: number, one: string) => `${n} ${one}${n === 1 ? '' : 's'}`;

function whoAsks(g: InboxQuestionGroup): string {
  const companies = [...new Set(g.jobs.map((j) => j.company))];
  const names = companies.length > 3 ? `${companies.slice(0, 3).join(', ')} and ${companies.length - 3} more` : companies.join(', ');
  const base = g.jobs.length === 1 ? `Asked by ${names}` : `Asked by ${plural(g.jobs.length, 'job')}: ${names}`;
  if (g.variants && g.variants.length > 1) {
    const pct = g.matchScore ?? 100;
    return `${base} · Grouped ${g.variants.length} similar wordings (${pct}% match)`;
  }
  return base;
}

/** Long enough to take back a slip, since a saved answer can send an application. */
const CHANGE_MS = 8000;
type State = 'open' | 'soon' | 'saving' | 'saved';

/** One question that saves itself: a choice a moment after it is made, typed text a moment after the user leaves it. */
function WaitingQuestion({ group: g, onSaved }: { group: InboxQuestionGroup; onSaved: () => void }) {
  const q = g.question;
  const typed = !choicesOf(q);
  const [value, setValue] = useState(q.draft ?? '');
  const [state, setState] = useState<State>('open');
  const pending = useRef<{ timer: ReturnType<typeof setTimeout>; answer: string } | null>(null);
  const save = useMutation({
    mutationFn: (answer: string) => api.inbox.answerQuestions({ [g.id]: answer }),
    // One after the other: each save rewrites the same encrypted record.
    scope: { id: 'inbox-answers' },
    onSuccess: () => { setState('saved'); onSaved(); },
    onError: (e) => { setState('open'); toast.error(errorMessage(e)); },
  });
  const { mutate } = save;

  const cancel = useCallback(() => {
    if (pending.current) clearTimeout(pending.current.timer);
    pending.current = null;
  }, []);
  const flush = useCallback(() => {
    const answer = pending.current?.answer;
    cancel();
    if (answer === undefined) return;
    setState('saving');
    mutate(answer);
  }, [cancel, mutate]);
  const saveSoon = (answer: string) => {
    cancel();
    if (!answer.trim()) return setState('open');
    pending.current = { answer: answer.trim(), timer: setTimeout(flush, CHANGE_MS) };
    setState('soon');
  };
  const saveNow = () => { saveSoon(value); flush(); };

  // Leaving the page keeps an answer that was about to be saved.
  useEffect(() => {
    const hidden = () => { if (document.visibilityState === 'hidden') flush(); };
    document.addEventListener('visibilitychange', hidden);
    return () => { document.removeEventListener('visibilitychange', hidden); flush(); };
  }, [flush]);

  const locked = state === 'saving' || state === 'saved';
  const isDraft = !!q.draft && value === q.draft;
  return (
    <li className="space-y-2 py-4 first:pt-0 last:pb-0">
      <QuestionInput
        id={`waiting-${g.id}`}
        question={q}
        note={whoAsks(g)}
        value={value}
        disabled={locked}
        onChange={(v) => {
          setValue(v);
          if (!typed) saveSoon(v);
          else { cancel(); setState('open'); }
        }}
        // A draft is used only when the user says so.
        onBlur={typed && !q.draft && state === 'open' ? () => saveSoon(value) : undefined}
      />
      {g.variants && g.variants.length > 1 && (
        <p className="text-xs text-muted-foreground">
          Also matches: {g.variants.filter((v) => v !== q.label).join(' · ')}
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2 text-sm empty:hidden" aria-live="polite">
        {state === 'soon' && (
          <>
            <span className="text-muted-foreground">Saving in a few seconds. You can still change it.</span>
            <Button type="button" variant="ghost" size="sm" onClick={() => { cancel(); if (!typed) setValue(''); setState('open'); }}>Undo</Button>
          </>
        )}
        {state === 'saving' && <span className="text-muted-foreground">Saving…</span>}
        {state === 'saved' && (
          <>
            <span className="flex items-center gap-1 font-medium text-success"><Check className="size-4" aria-hidden />Saved</span>
            <Link href={q.personal ? '/answers' : '/profile/answers'} className="text-primary underline">Change it for later forms</Link>
          </>
        )}
        {state === 'open' && typed && !!value.trim() && (
          <Button type="button" variant={isDraft ? 'primary' : 'outline'} size="sm" onMouseDown={(e) => e.preventDefault()} onClick={saveNow}>{q.draft ? 'Approve and save' : 'Save'}</Button>
        )}
      </div>
    </li>
  );
}

/** Every question that stops an application, once. One answer goes to every job that asks it. */
export function WaitingQuestions() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.inboxQuestions, queryFn: api.inbox.questions });
  // An answered question keeps its place until the page is left, so the next one doesn't jump under the pointer.
  const [answered, setAnswered] = useState<string[]>([]);
  const [seen, setSeen] = useState<InboxQuestionGroup[]>([]);
  const open = q.data;
  const [last, setLast] = useState(open);
  if (open && open !== last) {
    setLast(open);
    const byId = new Map(open.map((g) => [g.id, g]));
    const known = new Set(seen.map((g) => g.id));
    setSeen([...seen.filter((g) => byId.has(g.id) || answered.includes(g.id)), ...open.filter((g) => !known.has(g.id))]);
  }
  const groups = seen.length ? seen : (open ?? []);
  const left = (open ?? []).filter((g) => !answered.includes(g.id));
  if (!groups.length) return null;
  const jobs = new Set(left.flatMap((g) => g.jobs.map((j) => j.applicationId))).size;
  return (
    <Card className="mb-4 p-4">
      <h2 className="font-semibold">{left.length ? `${plural(left.length, 'question')} for ${plural(jobs, 'application')}` : 'All questions answered'}</h2>
      <p className="mb-4 mt-1 text-sm text-muted-foreground">Everything else on these forms is ready. Each answer saves by itself and goes to every job that asks the same thing.</p>
      <ul className="divide-y divide-border">
        {groups.filter((g) => g.question.fieldType !== 'file').map((g) => (
          <WaitingQuestion
            key={g.id}
            group={g}
            onSaved={() => {
              setAnswered((ids) => [...ids, g.id]);
              for (const queryKey of [keys.inbox, keys.applications, keys.stats, keys.personalAnswers, keys.profile, keys.qa]) void qc.invalidateQueries({ queryKey });
            }}
          />
        ))}
      </ul>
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
