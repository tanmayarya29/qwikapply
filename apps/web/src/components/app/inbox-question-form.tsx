'use client';
import { useState } from 'react';
import type { InboxQuestion } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { QuestionInput } from './question-input';

/** The questions of one application, saved together, answers keyed by the question key. */
export function InboxQuestionForm({
  questions,
  onSubmit,
  submitting = false,
}: {
  questions: InboxQuestion[];
  onSubmit: (answers: Record<string, string>) => void | Promise<void>;
  submitting?: boolean;
}) {
  const [values, setValues] = useState<Record<string, string>>({});
  const [tried, setTried] = useState(false);
  const askable = questions.filter((q) => q.fieldType !== 'file');
  const valueOf = (q: InboxQuestion) => values[q.key] ?? q.draft ?? '';
  const missing = (q: InboxQuestion) => q.required && !valueOf(q).trim();

  function submit(e: React.FormEvent) {
    e.preventDefault();
    setTried(true);
    if (askable.some(missing)) return;
    void onSubmit(Object.fromEntries(askable.map((q) => [q.key, valueOf(q).trim()]).filter(([, v]) => v)));
  }

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      {askable.map((q, i) => (
        <QuestionInput
          key={q.key}
          id={`inbox-q${i}-${q.key.replace(/[^a-z0-9]/gi, '')}`}
          question={q}
          value={valueOf(q)}
          onChange={(v) => setValues((all) => ({ ...all, [q.key]: v }))}
          error={tried && missing(q) ? 'This one needs an answer.' : undefined}
          showOptional
        />
      ))}
      {questions.length !== askable.length && (
        <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          This application also asks for a file. If it matters, open the job page and upload it there.
        </p>
      )}
      <Button type="submit" loading={submitting}>Save answers</Button>
    </form>
  );
}
