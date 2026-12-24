'use client';
import { useEffect } from 'react';
import { ExternalLink } from 'lucide-react';
import { useForm } from 'react-hook-form';
import type { InboxQuestion } from '@/lib/api';
import { Button } from '@/components/ui/button';
import { Field, Input, Select, Textarea } from '@/components/ui/form';

const INPUT_TYPE: Record<string, string> = { email: 'email', tel: 'tel', url: 'url', number: 'number', date: 'date' };
const YES_NO = ['Yes', 'No'];

/** True when every question is a signature: the reuse promise does not apply to these. */
export const onlySignatures = (questions: InboxQuestion[]) => {
  const asked = questions.filter((q) => q.fieldType !== 'file');
  return asked.length > 0 && asked.every((q) => q.signature);
};

/**
 * Renders one control per question (radio / select / text by field type) and hands back answers keyed
 * by the question key. Field names are positional so odd keys (dots, spaces) are safe.
 */
export function InboxQuestionForm({
  questions,
  onSubmit,
  submitting = false,
  submitLabel = 'Save answers',
  jobUrl,
  defaultName,
}: {
  questions: InboxQuestion[];
  onSubmit: (answers: Record<string, string>) => void | Promise<void>;
  submitting?: boolean;
  submitLabel?: string;
  /** The application's job page, linked from signature questions so the agreement can be read first. */
  jobUrl?: string | null;
  /** The user's full name, pre-filled into signature fields. */
  defaultName?: string;
}) {
  const {
    register,
    handleSubmit,
    getValues,
    setValue,
    formState: { errors },
  } = useForm<Record<string, string | boolean>>({ defaultValues: {} });

  const askable = questions.filter((q) => q.fieldType !== 'file');
  const hasFiles = questions.length !== askable.length;

  // The profile may load after the form mounts: fill empty signature fields once the name is known.
  useEffect(() => {
    if (!defaultName) return;
    askable.forEach((q, i) => {
      if (q.signature && !getValues(`q${i}`)) setValue(`q${i}`, defaultName);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultName]);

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
            {!q.required && <span className="font-normal text-muted-foreground"> (optional)</span>}
          </>
        );
        if (q.signature) {
          const agreeName = `agree${i}`;
          const agreeId = `${id}-agree`;
          return (
            <fieldset key={q.key} className="space-y-3 rounded-lg border border-border p-3">
              <legend className="px-1 text-sm font-medium">{q.label}</legend>
              <p className="text-sm text-muted-foreground">
                This signs an agreement for this application only. We never reuse your signature.
              </p>
              {q.description && (
                <div className="max-h-48 overflow-y-auto whitespace-pre-line rounded-lg bg-muted p-3 text-sm" tabIndex={0} aria-label="Agreement text">
                  {q.description}
                </div>
              )}
              {!!q.links?.length && (
                <ul className="space-y-1 text-sm">
                  {q.links.map((l) => (
                    <li key={l.url}>
                      <a href={l.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-primary underline">
                        {l.text} <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
                      </a>
                    </li>
                  ))}
                </ul>
              )}
              {jobUrl && (
                <a href={jobUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1 text-sm text-primary underline">
                  Read the agreement on the job page <ExternalLink className="size-3.5" aria-hidden /><span className="sr-only">(opens in a new tab)</span>
                </a>
              )}
              <Field label={label} htmlFor={id} error={error}>
                <Input id={id} type="text" autoComplete="name" aria-invalid={!!error} {...register(name, rules)} />
              </Field>
              <div>
                <label htmlFor={agreeId} className="flex cursor-pointer items-start gap-2 text-sm">
                  <input id={agreeId} type="checkbox" className="mt-0.5 size-4 accent-[var(--primary)]" {...register(agreeName, { required: true })} />
                  I’ve read the agreement and I agree
                </label>
                {errors[agreeName] && <p role="alert" className="mt-1 text-xs text-danger">Please confirm you’ve read and agree.</p>}
              </div>
            </fieldset>
          );
        }
        const choices = q.options?.length ? q.options : q.fieldType === 'checkbox' ? YES_NO : undefined;

        if (choices && (q.fieldType === 'radio' || q.fieldType === 'checkbox' || choices.length <= 4) && q.fieldType !== 'select') {
          return (
            <fieldset key={q.key} className="space-y-1.5">
              <legend className="text-sm font-medium">{label}</legend>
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
            <Field key={q.key} label={label} htmlFor={id} error={error}>
              <Select id={id} aria-invalid={!!error} defaultValue="" {...register(name, rules)}>
                <option value="" disabled>Choose one</option>
                {choices.map((o) => <option key={o} value={o}>{o}</option>)}
              </Select>
            </Field>
          );
        }
        return (
          <Field key={q.key} label={label} htmlFor={id} error={error}>
            {q.fieldType === 'textarea' ? (
              <Textarea id={id} aria-invalid={!!error} {...register(name, rules)} />
            ) : (
              <Input id={id} type={INPUT_TYPE[q.fieldType] ?? 'text'} aria-invalid={!!error} {...register(name, rules)} />
            )}
          </Field>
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
