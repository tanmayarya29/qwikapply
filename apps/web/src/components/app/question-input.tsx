'use client';
import { ExternalLink } from 'lucide-react';
import type { InboxQuestion } from '@/lib/api';
import { Field, Input, Select, Textarea } from '@/components/ui/form';

const INPUT_TYPE: Record<string, string> = { email: 'email', tel: 'tel', url: 'url', number: 'number', date: 'date' };
const YES_NO = ['Yes', 'No'];

export const choicesOf = (q: InboxQuestion) => (q.options?.length ? q.options : q.fieldType === 'checkbox' ? YES_NO : undefined);
/** Several choices are one answer with a choice per line. */
const split = (value: string) => value.split('\n').filter(Boolean);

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

const CHOICE = 'flex min-h-10 items-center gap-2 rounded-lg border border-input bg-card px-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-accent has-[:disabled]:opacity-60';

/** One question with the control that fits it: buttons, boxes for several choices, a list, or text. */
export function QuestionInput({
  question: q,
  id,
  value,
  onChange,
  onBlur,
  note,
  error,
  disabled = false,
  showOptional = false,
}: {
  question: InboxQuestion;
  id: string;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  note?: string;
  error?: string;
  disabled?: boolean;
  showOptional?: boolean;
}) {
  const label = (
    <>
      {q.label}
      {showOptional && !q.required && <span className="font-normal text-muted-foreground"> (optional)</span>}
    </>
  );
  const context = <>{note && <p className="text-xs text-muted-foreground">{note}</p>}<QuestionContext question={q} /></>;
  const choices = choicesOf(q);

  if (choices && (q.multiple || q.fieldType === 'radio' || q.fieldType === 'checkbox')) {
    const chosen = q.multiple ? split(value) : [value];
    const full = !!q.multiple && !!q.max && chosen.length >= q.max;
    return (
      <fieldset className="space-y-1.5" disabled={disabled}>
        <legend className="text-sm font-medium">{label}</legend>
        {context}
        {q.terms && (
          <p className="text-xs text-muted-foreground">
            Read all of it first. Your answer counts only for {q.terms.company} and this exact text.{q.terms.refusable ? ' The form also takes a no.' : ' If you don’t agree, the application is not sent.'}
          </p>
        )}
        {q.multiple && <p className="text-xs text-muted-foreground">{q.max ? `Choose up to ${q.max}.` : 'Choose all that apply.'}</p>}
        <div className="flex max-h-72 flex-wrap gap-2 overflow-y-auto">
          {choices.map((o) => {
            const checked = chosen.includes(o);
            const toggle = () => onChange(q.multiple ? choices.filter((c) => (c === o ? !checked : chosen.includes(c))).join('\n') : o);
            return (
              <label key={o} className={`${CHOICE} ${disabled ? '' : 'cursor-pointer'}`}>
                <input type={q.multiple ? 'checkbox' : 'radio'} name={id} value={o} checked={checked} disabled={disabled || (full && !checked)} onChange={toggle} className="accent-[var(--primary)]" />
                {o}
              </label>
            );
          })}
        </div>
        {error && <p role="alert" className="text-xs text-danger">{error}</p>}
      </fieldset>
    );
  }
  const control = { id, value, disabled, onBlur, 'aria-invalid': !!error };
  return (
    <div className="space-y-1.5">
      {context}
      <Field label={label} htmlFor={id} error={error} hint={q.draft && value === q.draft ? 'AI wrote this from your resume. Check it and change what you like.' : q.tooShort ? `You wrote “${q.tooShort}” before, which is too short for this question. Add a sentence or two.` : undefined}>
        {choices ? (
          <Select {...control} onChange={(e) => onChange(e.target.value)}>
            <option value="" disabled>Choose one</option>
            {choices.map((o) => <option key={o} value={o}>{o}</option>)}
          </Select>
        ) : q.fieldType === 'textarea' || q.draft ? (
          <Textarea {...control} rows={q.draft ? 7 : 4} onChange={(e) => onChange(e.target.value)} />
        ) : (
          <Input {...control} type={INPUT_TYPE[q.fieldType] ?? 'text'} onChange={(e) => onChange(e.target.value)} />
        )}
      </Field>
    </div>
  );
}
