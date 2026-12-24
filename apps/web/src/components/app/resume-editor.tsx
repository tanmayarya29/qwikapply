'use client';
import { useEffect } from 'react';
import { useFieldArray, useForm, type Control, type UseFormRegister, type FieldErrors } from 'react-hook-form';
import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ArrowDown, ArrowUp, Plus, Trash2 } from 'lucide-react';
import { api } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { formToStructured, resumeFormSchema, structuredToForm, type ResumeFormValues } from '@/lib/resume-form';
import { Button } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, Textarea } from '@/components/ui/form';

type Reg = UseFormRegister<ResumeFormValues>;

function RowControls({ index, count, label, onMove, onRemove }: { index: number; count: number; label: string; onMove: (from: number, to: number) => void; onRemove: () => void }) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      <Button variant="ghost" size="icon" aria-label={`Move ${label} up`} disabled={index === 0} onClick={() => onMove(index, index - 1)}>
        <ArrowUp className="size-4" />
      </Button>
      <Button variant="ghost" size="icon" aria-label={`Move ${label} down`} disabled={index === count - 1} onClick={() => onMove(index, index + 1)}>
        <ArrowDown className="size-4" />
      </Button>
      <Button variant="ghost" size="icon" aria-label={`Remove ${label}`} onClick={onRemove}>
        <Trash2 className="size-4" />
      </Button>
    </div>
  );
}

function Bullets({ control, register, index }: { control: Control<ResumeFormValues>; register: Reg; index: number }) {
  const { fields, append, remove, move } = useFieldArray({ control, name: `experience.${index}.bullets` });
  return (
    <div className="space-y-2">
      <p className="text-sm font-medium">What you did</p>
      {fields.length === 0 && <p className="text-xs text-muted-foreground">No bullet points yet.</p>}
      {fields.map((f, i) => (
        <div key={f.id} className="flex items-start gap-1">
          <Textarea
            aria-label={`Bullet ${i + 1} for experience ${index + 1}`}
            className="min-h-16 flex-1"
            {...register(`experience.${index}.bullets.${i}.text`)}
          />
          <RowControls index={i} count={fields.length} label={`bullet ${i + 1}`} onMove={move} onRemove={() => remove(i)} />
        </div>
      ))}
      <Button variant="outline" size="sm" onClick={() => append({ text: '' })}>
        <Plus className="size-4" aria-hidden />Add a bullet
      </Button>
    </div>
  );
}

function SectionTitle({ id, children, hint }: { id: string; children: React.ReactNode; hint?: string }) {
  return (
    <div>
      <h3 id={id} className="text-base font-semibold">{children}</h3>
      {hint && <p className="text-sm text-muted-foreground">{hint}</p>}
    </div>
  );
}

function errs(e: FieldErrors<ResumeFormValues>, path: string): string | undefined {
  let cur: unknown = e;
  for (const part of path.split('.')) cur = (cur as Record<string, unknown> | undefined)?.[part];
  return (cur as { message?: string } | undefined)?.message;
}

/** Structured resume editor. Saving updates the text we tailor from and refreshes the PDF. */
export function ResumeEditor({ id, onSaved }: { id: string; onSaved?: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: [...keys.resumes, id, 'structured'], queryFn: () => api.resumes.structured(id) });
  const form = useForm<ResumeFormValues>({ resolver: zodResolver(resumeFormSchema) as never, defaultValues: structuredToForm({
    contact: { name: '', email: '', phone: '', location: '' }, summary: '', experience: [], education: [], skills: [], projects: [], certifications: [], links: [],
  }) });
  const { register, control, handleSubmit, reset, formState } = form;
  const { errors, isDirty } = formState;
  const exp = useFieldArray({ control, name: 'experience' });
  const edu = useFieldArray({ control, name: 'education' });
  const proj = useFieldArray({ control, name: 'projects' });
  const certs = useFieldArray({ control, name: 'certifications' });
  const links = useFieldArray({ control, name: 'links' });

  useEffect(() => {
    if (q.data) reset(structuredToForm(q.data.structured));
  }, [q.data, reset]);

  const save = useMutation({
    mutationFn: (v: ResumeFormValues) => api.resumes.saveStructured(id, formToStructured(v)),
    onSuccess: (res) => {
      qc.setQueryData(['resumes', id, 'structured'], (old: unknown) => (old ? { ...(old as object), structured: res.structured } : old));
      reset(structuredToForm(res.structured));
      qc.invalidateQueries({ queryKey: keys.resumes });
      toast.success(res.rendered ? 'Saved. Your PDF is up to date.' : 'Saved. We’re refreshing your PDF in the background.');
      onSaved?.();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isLoading) return <Skeleton className="h-48" />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;

  return (
    <form onSubmit={handleSubmit((v) => save.mutate(v))} noValidate className="space-y-8" aria-label="Resume editor">
      <section aria-labelledby="re-contact" className="space-y-3">
        <SectionTitle id="re-contact">Contact</SectionTitle>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Full name" htmlFor="re-name" error={errs(errors, 'contact.name')}><Input id="re-name" {...register('contact.name')} /></Field>
          <Field label="Email" htmlFor="re-email" error={errs(errors, 'contact.email')}><Input id="re-email" type="email" {...register('contact.email')} /></Field>
          <Field label="Phone" htmlFor="re-phone" error={errs(errors, 'contact.phone')}><Input id="re-phone" {...register('contact.phone')} /></Field>
          <Field label="Location" htmlFor="re-loc" error={errs(errors, 'contact.location')}><Input id="re-loc" {...register('contact.location')} /></Field>
        </div>
      </section>

      <section aria-labelledby="re-summary" className="space-y-3">
        <SectionTitle id="re-summary">Summary</SectionTitle>
        <Field label="A few sentences about you" htmlFor="re-sum" error={errs(errors, 'summary')}><Textarea id="re-sum" {...register('summary')} /></Field>
      </section>

      <section aria-labelledby="re-exp" className="space-y-3">
        <SectionTitle id="re-exp" hint="Most recent first. Use the arrows to reorder.">Experience</SectionTitle>
        {exp.fields.map((f, i) => (
          <div key={f.id} className="space-y-3 rounded-xl border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Job {i + 1}</p>
              <RowControls index={i} count={exp.fields.length} label={`job ${i + 1}`} onMove={exp.move} onRemove={() => exp.remove(i)} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Job title" htmlFor={`re-exp-title-${i}`} error={errs(errors, `experience.${i}.title`)}><Input id={`re-exp-title-${i}`} {...register(`experience.${i}.title`)} /></Field>
              <Field label="Company" htmlFor={`re-exp-co-${i}`} error={errs(errors, `experience.${i}.company`)}><Input id={`re-exp-co-${i}`} {...register(`experience.${i}.company`)} /></Field>
              <Field label="Started" htmlFor={`re-exp-start-${i}`} hint="For example, Jan 2020"><Input id={`re-exp-start-${i}`} {...register(`experience.${i}.start`)} /></Field>
              <Field label="Ended" htmlFor={`re-exp-end-${i}`} hint="Or write Present"><Input id={`re-exp-end-${i}`} {...register(`experience.${i}.end`)} /></Field>
              <Field label="Location" htmlFor={`re-exp-loc-${i}`} className="sm:col-span-2"><Input id={`re-exp-loc-${i}`} {...register(`experience.${i}.location`)} /></Field>
            </div>
            <Bullets control={control} register={register} index={i} />
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => exp.append({ company: '', title: '', location: '', start: '', end: '', bullets: [] })}>
          <Plus className="size-4" aria-hidden />Add a job
        </Button>
      </section>

      <section aria-labelledby="re-edu" className="space-y-3">
        <SectionTitle id="re-edu">Education</SectionTitle>
        {edu.fields.map((f, i) => (
          <div key={f.id} className="space-y-3 rounded-xl border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">School {i + 1}</p>
              <RowControls index={i} count={edu.fields.length} label={`school ${i + 1}`} onMove={edu.move} onRemove={() => edu.remove(i)} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="School" htmlFor={`re-edu-s-${i}`}><Input id={`re-edu-s-${i}`} {...register(`education.${i}.school`)} /></Field>
              <Field label="Degree" htmlFor={`re-edu-d-${i}`}><Input id={`re-edu-d-${i}`} {...register(`education.${i}.degree`)} /></Field>
              <Field label="Field of study" htmlFor={`re-edu-f-${i}`}><Input id={`re-edu-f-${i}`} {...register(`education.${i}.field`)} /></Field>
              <Field label="GPA (optional)" htmlFor={`re-edu-g-${i}`}><Input id={`re-edu-g-${i}`} {...register(`education.${i}.gpa`)} /></Field>
              <Field label="Started" htmlFor={`re-edu-st-${i}`}><Input id={`re-edu-st-${i}`} {...register(`education.${i}.start`)} /></Field>
              <Field label="Ended" htmlFor={`re-edu-en-${i}`}><Input id={`re-edu-en-${i}`} {...register(`education.${i}.end`)} /></Field>
            </div>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => edu.append({ school: '', degree: '', field: '', start: '', end: '', gpa: '' })}>
          <Plus className="size-4" aria-hidden />Add a school
        </Button>
      </section>

      <section aria-labelledby="re-skills" className="space-y-3">
        <SectionTitle id="re-skills">Skills</SectionTitle>
        <Field label="Your skills" htmlFor="re-sk" hint="Separate with commas or new lines." error={errs(errors, 'skills')}><Textarea id="re-sk" {...register('skills')} /></Field>
      </section>

      <section aria-labelledby="re-proj" className="space-y-3">
        <SectionTitle id="re-proj">Projects</SectionTitle>
        {proj.fields.map((f, i) => (
          <div key={f.id} className="space-y-3 rounded-xl border border-border p-3">
            <div className="flex items-center justify-between gap-2">
              <p className="text-sm font-medium">Project {i + 1}</p>
              <RowControls index={i} count={proj.fields.length} label={`project ${i + 1}`} onMove={proj.move} onRemove={() => proj.remove(i)} />
            </div>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <Field label="Name" htmlFor={`re-pr-n-${i}`}><Input id={`re-pr-n-${i}`} {...register(`projects.${i}.name`)} /></Field>
              <Field label="Link (optional)" htmlFor={`re-pr-u-${i}`} error={errs(errors, `projects.${i}.url`)}><Input id={`re-pr-u-${i}`} {...register(`projects.${i}.url`)} /></Field>
            </div>
            <Field label="Description" htmlFor={`re-pr-d-${i}`}><Textarea id={`re-pr-d-${i}`} {...register(`projects.${i}.description`)} /></Field>
            <Field label="Bullet points" htmlFor={`re-pr-b-${i}`} hint="One per line."><Textarea id={`re-pr-b-${i}`} {...register(`projects.${i}.bullets`)} /></Field>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => proj.append({ name: '', url: '', description: '', bullets: '' })}>
          <Plus className="size-4" aria-hidden />Add a project
        </Button>
      </section>

      <section aria-labelledby="re-cert" className="space-y-3">
        <SectionTitle id="re-cert">Certifications</SectionTitle>
        {certs.fields.map((f, i) => (
          <div key={f.id} className="flex flex-wrap items-end gap-2">
            <Field label="Certification" htmlFor={`re-ce-n-${i}`} className="min-w-40 flex-1"><Input id={`re-ce-n-${i}`} {...register(`certifications.${i}.name`)} /></Field>
            <Field label="Issued by" htmlFor={`re-ce-i-${i}`} className="min-w-32 flex-1"><Input id={`re-ce-i-${i}`} {...register(`certifications.${i}.issuer`)} /></Field>
            <Field label="Date" htmlFor={`re-ce-d-${i}`} className="w-28"><Input id={`re-ce-d-${i}`} {...register(`certifications.${i}.date`)} /></Field>
            <Button variant="ghost" size="icon" aria-label={`Remove certification ${i + 1}`} onClick={() => certs.remove(i)}><Trash2 className="size-4" /></Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => certs.append({ name: '', issuer: '', date: '' })}>
          <Plus className="size-4" aria-hidden />Add a certification
        </Button>
      </section>

      <section aria-labelledby="re-links" className="space-y-3">
        <SectionTitle id="re-links">Links</SectionTitle>
        {links.fields.map((f, i) => (
          <div key={f.id} className="flex flex-wrap items-start gap-2">
            <Field label="Label" htmlFor={`re-li-l-${i}`} className="w-36"><Input id={`re-li-l-${i}`} placeholder="LinkedIn" {...register(`links.${i}.label`)} /></Field>
            <Field label="Address" htmlFor={`re-li-u-${i}`} className="min-w-48 flex-1" error={errs(errors, `links.${i}.url`)}><Input id={`re-li-u-${i}`} placeholder="https://" {...register(`links.${i}.url`)} /></Field>
            <Button variant="ghost" size="icon" className="mt-6" aria-label={`Remove link ${i + 1}`} onClick={() => links.remove(i)}><Trash2 className="size-4" /></Button>
          </div>
        ))}
        <Button variant="outline" size="sm" onClick={() => links.append({ label: '', url: '' })}>
          <Plus className="size-4" aria-hidden />Add a link
        </Button>
      </section>

      <div className="sticky bottom-0 -mx-1 flex items-center gap-3 border-t border-border bg-background/95 px-1 py-3 backdrop-blur">
        <Button type="submit" loading={save.isPending} disabled={!isDirty}>Save changes</Button>
        <p role="status" className="text-sm text-muted-foreground">
          {isDirty ? 'You have unsaved changes.' : 'Everything is saved.'}
        </p>
      </div>
    </form>
  );
}
