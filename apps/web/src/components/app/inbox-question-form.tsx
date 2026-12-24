'use client';
import { ExternalLink } from 'lucide-react';
import { useForm } from 'react-hook-form';
import type { InboxQuestion } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form';

const INPUT_TYPE: Record<string, string> = { email: 'email', tel: 'tel', url: 'url', number: 'number', date: 'date' };
const YES_NO = ['Yes', 'No'];

/** The text and links the company put next to the question. */
function QuestionContext({ question: q }: { question: InboxQuestion }) {
  if (!q.description && !q.links?.length) return null;
  return (
    <div className="space-y-2 rounded-lg bg-muted p-3 text-sm">
      {q.description && (
        <div className="max-h-48 overflow-y-auto whitespace-pre-line" tabIndex={0} role="region" aria-label="More about this question">{q.description}</div>
      )}
      {q.links?.map((l) => (
        <a key={l.url} href={l.url} target="_blank" rel="noopener noreferrer" className="flex w-fit items-center gap-1 text-primary underline">
          {l.text} <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
        </a>
      ))}
    </div>
  );
}

/**
 * Renders one control per question (radio / select / text by field type) and hands back answers keyed
 * by the question key. Field names are positional so odd keys (dots, spaces) are safe.
 */
export function InboxQuestionForm({
  questions,
  onSubmit,
  submitting = false,
  submitLabel = 'Save answers',
  hideOptional = false,
}: {
  questions: (InboxQuestion & { note?: string })[];
  hideOptional?: boolean;
  onSubmit: (answers: Record<string, string>) => void | Promise<void>;
  submitting?: boolean;
  submitLabel?: string;
}) {
  const {
    register,
    handleSubmit,
    formState: { errors },
  } = useForm<Record<string, string | boolean>>({ defaultValues: {} });

  const askable = questions.filter((q) => q.fieldType !== 'file');
  const hasFiles = questions.length !== askable.length;

  function submit(values: Record<string, string | boolean>) {
    const answers: Record<string, string> = {};
    askable.forEach((q, i) => {
      const v = (values[`q${i}`] ?? '').toString().trim();
      if (v) answers[q.key] = v;
    });
    return onSubmit(answers);
  }

  return (
    <form onSubmit={handleSubmit(submit)} className="space-y-4" noValidate>
      {askable.map((q, i) => {
        const name = `q${i}`;
        const id = `inbox-${name}-${q.key.replace(/[^a-z0-9]/gi, '')}`;
        const error = errors[name] ? 'This one needs an answer.' : undefined;
        const rules = { required: q.required };
        const label = (
          <>
            {q.label}
            {!q.required && !hideOptional && <span className="font-normal text-muted-foreground"> (optional)</span>}
          </>
        );
        const context = <>{q.note && <p className="text-xs text-muted-foreground">{q.note}</p>}<QuestionContext question={q} /></>;
        const choices = q.options?.length ? q.options : q.fieldType === 'checkbox' ? YES_NO : undefined;

        if (choices && (q.fieldType === 'radio' || q.fieldType === 'checkbox' || choices.length <= 4) && q.fieldType !== 'select') {
          return (
            <fieldset key={q.key} className="space-y-1.5">
              <legend className="text-sm font-medium">{label}</legend>
              {context}
              <div className="flex flex-wrap gap-2">
                {choices.map((o) => (
                  <label key={o} className="flex min-h-10 cursor-pointer items-center gap-2 rounded-lg border border-input bg-card px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-accent">
                    <input type="radio" value={o} className="accent-[var(--primary)]" {...register(name, rules)} />
                    {o}
                  </label>
                ))}
              </div>
              {error && <p role="alert" className="text-xs text-danger">{error}</p>}
            </fieldset>
          );
        }
        if (choices) {
          return (
            <div key={q.key} className="space-y-1.5">
              {context}
              <Field label={label} htmlFor={id} error={error}>
                <Select id={id} aria-invalid={!!error} defaultValue="" {...register(name, rules)}>
                  <option value="" disabled>Choose one</option>
                  {choices.map((o) => <option key={o} value={o}>{o}</option>)}
                </Select>
              </Field>
            </div>
          );
        }
        return (
          <div key={q.key} className="space-y-1.5">
            {context}
            <Field label={label} htmlFor={id} error={error}>
              {q.fieldType === 'textarea' ? (
                <Textarea id={id} aria-invalid={!!error} {...register(name, rules)} />
              ) : (
                <Input id={id} type={INPUT_TYPE[q.fieldType] ?? 'text'} aria-invalid={!!error} {...register(name, rules)} />
              )}
            </Field>
          </div>
        );
      })}
      {hasFiles && (
        <p className="rounded-lg bg-muted p-3 text-sm text-muted-foreground">
          This application also asks for a file. If it matters, open the job page and upload it there.
        </p>
      )}
      <Button type="submit" loading={submitting}>{submitLabel}</Button>
    </form>
  );
}
