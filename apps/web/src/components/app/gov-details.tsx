'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type GovPersonal } from '@/lib/api';
import { CATEGORY_LABELS, DETAIL_GROUPS } from '@/lib/gov-jobs';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, Select } from '@/components/ui/form';
import { ConfirmDialog } from './confirm-dialog';

function DetailsForm({ saved }: { saved: Record<string, string> }) {
  const qc = useQueryClient();
  const [v, setV] = useState(saved);
  const save = useMutation({
    mutationFn: () => api.gov.saveDetails(v),
    onSuccess: (r) => {
      toast.success('Saved.');
      qc.setQueryData(keys.govDetails, r);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <form className="space-y-5" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
      {DETAIL_GROUPS.map((g) => (
        <Card key={g.title} className="p-4">
          <fieldset>
            <legend className="text-base font-semibold">{g.title}</legend>
            {g.note && <p className="mt-1 text-sm text-muted-foreground">{g.note}</p>}
            <div className="mt-3 grid gap-3 sm:grid-cols-2">
              {g.fields.map(([k, label]) => (
                <Field key={k} label={label} htmlFor={`gd-${k}`}>
                  <Input id={`gd-${k}`} value={v[k] ?? ''} maxLength={300} autoComplete="off" onChange={(e) => setV({ ...v, [k]: e.target.value })} />
                </Field>
              ))}
            </div>
          </fieldset>
        </Card>
      ))}
      <Button type="submit" loading={save.isPending}>Save my details</Button>
    </form>
  );
}

function PersonalForm({ saved }: { saved: GovPersonal }) {
  const qc = useQueryClient();
  const [consent, setConsent] = useState(saved.allowed);
  const [birthDate, setBirthDate] = useState(saved.birthDate ?? '');
  const [category, setCategory] = useState<string>(saved.category ?? '');
  const [disability, setDisability] = useState(saved.benchmarkDisability === null ? '' : saved.benchmarkDisability ? 'yes' : 'no');
  const [asking, setAsking] = useState(false);
  const save = useMutation({
    mutationFn: () => api.gov.savePersonal({
      consent: true,
      ...(birthDate ? { birthDate } : {}),
      ...(category ? { category: category as NonNullable<Parameters<typeof api.gov.savePersonal>[0]['category']> } : {}),
      ...(disability ? { benchmarkDisability: disability === 'yes' } : {}),
    }),
    onSuccess: (r) => {
      toast.success('Saved.');
      qc.setQueryData(keys.govPersonal, r);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const forget = useMutation({
    mutationFn: api.gov.forgetPersonal,
    onSuccess: () => {
      toast.success('Wiped.');
      setAsking(false);
      setConsent(false); setBirthDate(''); setCategory(''); setDisability('');
      qc.invalidateQueries({ queryKey: keys.gov });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="p-4">
      <h2 className="text-base font-semibold">Birth date, category and disability</h2>
      <p className="mt-1 text-sm text-muted-foreground">Off unless you turn it on. Used only to fill official government forms and check age limits, never for other job applications, and never sent to an AI service.</p>
      <label className="mt-3 flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-0.5 size-4" checked={consent} disabled={saved.allowed} onChange={(e) => setConsent(e.target.checked)} />
        <span>I agree that QwikApply saves these, encrypted, to fill government forms for me. I can wipe them at any time.</span>
      </label>
      {consent && (
        <form className="mt-4 space-y-4" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <Field label="Date of birth" hint="As on your class 10 certificate" htmlFor="gp-dob"><Input id="gp-dob" type="date" value={birthDate} onChange={(e) => setBirthDate(e.target.value)} /></Field>
            <Field label="Category" htmlFor="gp-cat">
              <Select id="gp-cat" value={category} onChange={(e) => setCategory(e.target.value)}>
                <option value="">Not saved</option>
                {Object.entries(CATEGORY_LABELS).map(([k, l]) => <option key={k} value={k}>{l}</option>)}
              </Select>
            </Field>
            <Field label="Benchmark disability (40% or more)" htmlFor="gp-dis">
              <Select id="gp-dis" value={disability} onChange={(e) => setDisability(e.target.value)}>
                <option value="">Not saved</option>
                <option value="yes">Yes</option>
                <option value="no">No</option>
              </Select>
            </Field>
          </div>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" loading={save.isPending}>Save these</Button>
            {saved.allowed && <Button variant="outline" onClick={() => setAsking(true)}>Turn off and wipe</Button>}
          </div>
        </form>
      )}
      <ConfirmDialog open={asking} onOpenChange={setAsking} title="Wipe these answers?" description="Your birth date, category and disability answers are deleted, along with any saved caste, EWS or disability certificate." confirmLabel="Wipe them" loading={forget.isPending} onConfirm={() => forget.mutate()} />
    </Card>
  );
}

export function GovDetails() {
  const details = useQuery({ queryKey: keys.govDetails, queryFn: api.gov.details });
  const personal = useQuery({ queryKey: keys.govPersonal, queryFn: api.gov.personal });
  if (details.isError || personal.isError) return <ErrorState message={errorMessage(details.error ?? personal.error)} onRetry={() => { details.refetch(); personal.refetch(); }} />;
  if (!details.data || !personal.data) return <Skeleton className="h-64" />;
  return (
    <div className="space-y-5">
      <p className="text-sm text-muted-foreground">Fill this once. In Chrome, the QwikApply button copies it into official forms, and you check it there. Gender, religion and ID numbers are never saved, so you type those yourself.</p>
      <PersonalForm saved={personal.data} />
      <DetailsForm saved={details.data.details} />
    </div>
  );
}
