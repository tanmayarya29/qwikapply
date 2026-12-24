'use client';
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertTriangle, Check } from 'lucide-react';
import { api, optionalApi, type AutopilotSettings } from '@/lib/api';
import { errorMessage, keys, useAutopilot } from '@/lib/queries';
import {
  PRESETS, clampToLimits, mapServerErrors, matchPreset, resolveLimits, riskWarnings, toUpdate, toValues, validate,
  type AutomationValues, type FieldName,
} from '@/lib/automation-controls';
import { cn, timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, SwitchRow } from '@/components/ui/form';

type Errors = Partial<Record<FieldName, string>>;

function NumberField({ id, label, hint, value, onChange, error, min, max, step, unit }: {
  id: string; label: string; hint?: string; value: number; onChange: (n: number) => void; error?: string;
  min: number; max: number; step?: number; unit?: string;
}) {
  return (
    <Field label={label} htmlFor={id} hint={hint} error={error}>
      <div className="flex items-center gap-2">
        <Input id={id} type="number" inputMode="decimal" className="max-w-28" min={min} max={max} step={step ?? 1}
          value={Number.isNaN(value) ? '' : value} onChange={(e) => onChange(e.target.value === '' ? NaN : Number(e.target.value))} />
        {unit && <span className="text-sm text-muted-foreground" aria-hidden>{unit}</span>}
      </div>
    </Field>
  );
}

function Group({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <fieldset className="space-y-3">
      <legend className="text-base font-semibold">{title}</legend>
      {description && <p className="text-sm text-muted-foreground">{description}</p>}
      {children}
    </fieldset>
  );
}

export function AutomationControls() {
  const qc = useQueryClient();
  const q = useAutopilot();
  const devices = useQuery({ queryKey: ['optional', 'extension'], queryFn: optionalApi.extension.devices, retry: false });
  const [draft, setV] = useState<AutomationValues | null>(null);
  const [serverErrors, setServerErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string>();
  const [showErrors, setShowErrors] = useState(false);

  const limits = useMemo(() => resolveLimits(q.data), [q.data]);
  const saved = useMemo(() => (q.data ? toValues(q.data) : null), [q.data]);
  const v = draft ?? saved;

  const save = useMutation({
    mutationFn: (x: AutomationValues) => api.autopilot.update(toUpdate(x)),
    onSuccess: (d: AutopilotSettings) => {
      qc.setQueryData(keys.autopilot, d);
      setV(null);
      setServerErrors({}); setFormError(undefined); setShowErrors(false);
      toast.success('Automation settings saved.');
    },
    onError: (e) => {
      const m = mapServerErrors(errorMessage(e));
      setServerErrors(m.fields);
      setFormError(m.form ?? (Object.keys(m.fields).length ? 'Some values are outside what’s allowed. Fix the fields marked below.' : undefined));
      toast.error(errorMessage(e));
    },
  });

  if (q.isLoading) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-24" />)}</div>;
  if (q.isError || !q.data || !v || !saved) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;

  const errs: Errors = { ...serverErrors, ...(showErrors || Object.keys(validate(v, limits)).length ? validate(v, limits) : {}) };
  const hasErrors = Object.keys(validate(v, limits)).length > 0;
  const dirty = JSON.stringify(toUpdate(v)) !== JSON.stringify(toUpdate(saved));
  const preset = matchPreset(v);
  const warnings = riskWarnings(v);
  const set = <K extends keyof AutomationValues>(k: K, val: AutomationValues[K]) => {
    setV({ ...v, [k]: val });
    if (serverErrors[k]) setServerErrors({ ...serverErrors, [k]: undefined });
  };
  const L = limits;
  const lastScan = (devices.data ?? []).map((d) => d.lastScanAt).filter((x): x is string => !!x).sort().pop();

  return (
    <form
      noValidate
      className="space-y-8"
      onSubmit={(e) => {
        e.preventDefault();
        if (hasErrors) { setShowErrors(true); return; }
        save.mutate(v);
      }}
    >
      <Group title="Start from a preset" description="Pick one to fill in the fields below, then press Save. You can still change any number.">
        <div role="radiogroup" aria-label="Preset" className="grid gap-2 sm:grid-cols-3">
          {PRESETS.map((p) => {
            const on = preset === p.id;
            return (
              <button key={p.id} type="button" role="radio" aria-checked={on}
                onClick={() => { setV(clampToLimits(p.values, limits)); setServerErrors({}); }}
                className={cn('rounded-xl border p-3 text-left', on ? 'border-primary bg-accent' : 'border-border bg-card')}>
                <span className="flex items-center gap-1 text-sm font-semibold">{on && <Check className="size-4" aria-hidden />}{p.title}</span>
                <span className="block text-xs text-muted-foreground">{p.body}</span>
              </button>
            );
          })}
        </div>
        <p className="text-sm">
          Current settings: <strong>{preset === 'custom' ? 'Custom' : PRESETS.find((p) => p.id === preset)!.title}</strong>
        </p>
      </Group>

      <Group title="Finding jobs" description="We look for new jobs by running searches in your own Chrome, through the browser extension, so it looks like you browsing.">
        <p className="text-sm">
          <Link href="#extension" className="text-primary underline">Set up the browser extension</Link>
          {lastScan && <span className="text-muted-foreground"> · Last scan {timeAgo(lastScan)}</span>}
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <NumberField id="scanMaxPerDay" label="Scans per day" hint={`Between ${L.scanMaxPerDay.min} and ${L.scanMaxPerDay.max}.`} value={v.scanMaxPerDay}
            onChange={(n) => set('scanMaxPerDay', n)} error={errs.scanMaxPerDay} min={L.scanMaxPerDay.min} max={L.scanMaxPerDay.max} />
          <NumberField id="scanGapHours" label="Minimum hours between scans" hint="In steps of half an hour, for example 1.5." value={v.scanGapHours}
            onChange={(n) => set('scanGapHours', n)} error={errs.scanGapHours} min={L.scanMinGapMinutes.min / 60} max={L.scanMinGapMinutes.max / 60} step={0.5} unit="hours" />
          <NumberField id="scanMaxPages" label="Pages per search" hint="How many pages of results to read for each search." value={v.scanMaxPages}
            onChange={(n) => set('scanMaxPages', n)} error={errs.scanMaxPages} min={L.scanMaxPages.min} max={L.scanMaxPages.max} />
          <NumberField id="scanSearches" label="Searches per scan" hint={`How many searches to run each time we scan. Between ${L.scanSearches.min} and ${L.scanSearches.max}.`} value={v.scanSearches}
            onChange={(n) => set('scanSearches', n)} error={errs.scanSearches} min={L.scanSearches.min} max={L.scanSearches.max} />
        </div>
      </Group>

      <Group title="Applying">
        <Card className="space-y-2 p-4">
          <h3 className="text-sm font-semibold">On company job sites (Greenhouse, Lever, Ashby, Workable)</h3>
          <SwitchRow title="Apply on company job sites" description="We fill in and send these applications for you from our servers." checked={v.serverApplyEnabled} onCheckedChange={(x) => set('serverApplyEnabled', x)} />
        </Card>
        <Card className="space-y-3 p-4">
          <h3 className="text-sm font-semibold">On LinkedIn (Easy Apply, in your Chrome)</h3>
          <SwitchRow title="Apply on LinkedIn" description="Uses your own Chrome and your own LinkedIn sign-in. Chrome needs to be open." checked={v.linkedinApplyEnabled} onCheckedChange={(x) => set('linkedinApplyEnabled', x)} />
          <div className="grid gap-4 sm:grid-cols-2">
            <NumberField id="linkedinDailyCap" label="LinkedIn applications per day" hint={`Between ${L.linkedinDailyCap.min} and ${L.linkedinDailyCap.max}. 0 means none.`} value={v.linkedinDailyCap}
              onChange={(n) => set('linkedinDailyCap', n)} error={errs.linkedinDailyCap} min={L.linkedinDailyCap.min} max={L.linkedinDailyCap.max} />
            <NumberField id="linkedinGapMinutes" label="Minutes between LinkedIn applications" hint="The real wait varies a little longer, on purpose." value={v.linkedinGapMinutes}
              onChange={(n) => set('linkedinGapMinutes', n)} error={errs.linkedinGapMinutes} min={L.linkedinMinGapSeconds.min / 60} max={L.linkedinMinGapSeconds.max / 60} unit="minutes" />
          </div>
          <p className="text-xs text-muted-foreground">
            Applications per day across everything is set in <Link href="#autopilot" className="text-primary underline">Autopilot</Link> (“Most applications per day”: {q.data.dailyCap}). It always applies on top of these.
          </p>
        </Card>
      </Group>

      <Group title="How many at once" description="More at once is faster. Different companies run side by side, but we always space out applications to the same company.">
        <NumberField id="serverParallel" label="Applications at the same time on company sites" hint={`Between ${L.serverParallel.min} and ${L.serverParallel.max}.`} value={v.serverParallel}
          onChange={(n) => set('serverParallel', n)} error={errs.serverParallel} min={L.serverParallel.min} max={L.serverParallel.max} />
        <div role="radiogroup" aria-labelledby="scan-tabs-label" aria-describedby="scan-tabs-hint" className="space-y-1.5">
          <p id="scan-tabs-label" className="text-sm font-medium">LinkedIn search tabs at once</p>
          <div className="inline-flex overflow-hidden rounded-lg border border-input">
            {[1, 2, 3, 4, 5].map((n) => {
              const on = v.scanParallel === n;
              const disabled = n > L.scanParallel.max || n < L.scanParallel.min;
              return (
                <button key={n} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => set('scanParallel', n)}
                  className={cn('inline-flex min-h-10 items-center gap-1 px-4 text-sm font-medium disabled:opacity-50', on ? 'bg-primary text-primary-foreground' : 'bg-card')}>
                  {on && <Check className="size-4" aria-hidden />}{n}
                </button>
              );
            })}
          </div>
          <p id="scan-tabs-hint" className="text-xs text-muted-foreground">
            Each tab searches a different job title at the same time, so a scan finishes sooner. More tabs look less like a person browsing.
          </p>
          {errs.scanParallel && <p role="alert" className="text-xs text-danger">{errs.scanParallel}</p>}
        </div>
        <div role="radiogroup" aria-labelledby="tabs-label" aria-describedby="tabs-hint" className="space-y-1.5">
          <p id="tabs-label" className="text-sm font-medium">LinkedIn tabs</p>
          <div className="inline-flex overflow-hidden rounded-lg border border-input">
            {([[1, 'One at a time'], [2, 'Scan while applying']] as const).map(([n, label]) => {
              const on = v.extensionTabs === n;
              const disabled = n > L.extensionTabs.max;
              return (
                <button key={n} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => set('extensionTabs', n)}
                  className={cn('inline-flex min-h-10 items-center gap-1 px-4 text-sm font-medium disabled:opacity-50', on ? 'bg-primary text-primary-foreground' : 'bg-card')}>
                  {on && <Check className="size-4" aria-hidden />}{label}
                </button>
              );
            })}
          </div>
          <p id="tabs-hint" className="text-xs text-muted-foreground">
            “Scan while applying” uses a second tab so finding jobs doesn’t wait for applications. It is faster, but LinkedIn may restrict accounts that act too fast.
          </p>
          {errs.extensionTabs && <p role="alert" className="text-xs text-danger">{errs.extensionTabs}</p>}
        </div>
      </Group>

      {warnings.length > 0 && (
        <div role="status" className="space-y-1 rounded-xl border border-warning-solid bg-warning-bg p-3 text-sm text-warning">
          {warnings.map((w) => (
            <p key={w.id} className="flex items-start gap-2"><AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden /><span><strong>Careful: </strong>{w.text}</span></p>
          ))}
          <p className="text-xs">You can still save. These are cautions, not errors.</p>
        </div>
      )}
      {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={save.isPending} disabled={!dirty}>Save</Button>
        <Button type="button" variant="ghost" disabled={!dirty || save.isPending} onClick={() => { setV(null); setServerErrors({}); setShowErrors(false); }}>Undo changes</Button>
        <span className="text-sm text-muted-foreground" role="status">{dirty ? 'Unsaved changes' : 'All saved'}</span>
      </div>
    </form>
  );
}
