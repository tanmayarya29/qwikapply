'use client';
import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type AutopilotSettings, type AutopilotUpdate } from '@/lib/api';
import { rangeError } from '@/lib/automation-controls';
import { errorMessage, keys, useAutopilot } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, SwitchRow } from '@/components/ui/form';

export function useSaveAutopilot(onSaved: () => void) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (x: AutopilotUpdate) => api.autopilot.update(x),
    onSuccess: (d: AutopilotSettings) => {
      qc.setQueryData(keys.autopilot, d);
      void qc.invalidateQueries({ queryKey: keys.easyApply });
      void qc.invalidateQueries({ queryKey: keys.siteApply });
      onSaved();
      toast.success('Settings saved.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
}

export function NumberField({ id, label, hint, value, onChange, range }: {
  id: string; label: string; hint?: string; value: number; onChange: (n: number) => void; range: { min: number; max: number };
}) {
  return (
    <Field label={label} htmlFor={id} hint={hint} error={rangeError(value, range)}>
      <Input id={id} type="number" inputMode="numeric" className="max-w-28" min={range.min} max={range.max}
        value={Number.isNaN(value) ? '' : value} onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))} />
    </Field>
  );
}

/** Applying from our servers on the job systems whose terms allow it. */
export function AutomationControls() {
  const q = useAutopilot();
  const [draft, setDraft] = useState<{ on: boolean; parallel: number } | null>(null);
  const save = useSaveAutopilot(() => setDraft(null));

  if (q.isLoading) return <Skeleton className="h-40" />;
  if (q.isError || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;

  const saved = { on: q.data.serverApplyEnabled, parallel: q.data.serverParallel };
  const v = draft ?? saved;
  const range = q.data.limits.serverParallel;
  const dirty = v.on !== saved.on || v.parallel !== saved.parallel;
  return (
    <form noValidate onSubmit={(e) => { e.preventDefault(); if (!rangeError(v.parallel, range)) save.mutate({ serverApplyEnabled: v.on, serverParallel: v.parallel }); }}>
      <Card className="space-y-4 p-4">
        <SwitchRow title="Apply on company job sites" description="We fill in and send these applications for you from our servers." checked={v.on} onCheckedChange={(on) => setDraft({ ...v, on })} />
        <NumberField id="serverParallel" label="Applications at the same time" hint="Different companies run side by side. Applications to the same company are always spaced out."
          value={v.parallel} onChange={(parallel) => setDraft({ ...v, parallel })} range={range} />
        <Button type="submit" loading={save.isPending} disabled={!dirty || !!rangeError(v.parallel, range)}>Save</Button>
      </Card>
    </form>
  );
}
