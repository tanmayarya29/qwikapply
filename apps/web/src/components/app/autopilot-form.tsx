'use client';
import { useEffect, useMemo } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { Check } from 'lucide-react';
import { api, type AutopilotMode, type AutopilotSettings, type AutopilotUpdate } from '@/lib/api';
import { errorMessage, keys, useAutopilot } from '@/lib/queries';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, Select, Switch, SwitchRow, Textarea } from '@/components/ui/form';

export const MODES: { id: AutopilotMode; title: string; body: string }[] = [
  { id: 'review', title: 'Review each', body: 'We get everything ready. You approve each application before it’s sent.' },
  { id: 'auto_threshold', title: 'Auto for strong matches', body: 'We send applications that score above your bar. Anything lower waits for you.' },
  { id: 'full_auto', title: 'Fully automatic', body: 'We send every application that passes your filters. Best once you trust it.' },
];

const DAYS = [
  [1, 'Mon'], [2, 'Tue'], [3, 'Wed'], [4, 'Thu'], [5, 'Fri'], [6, 'Sat'], [7, 'Sun'],
] as const;

interface Values {
  mode: AutopilotMode;
  dryRun: boolean;
  minMatchScore: number;
  autoApplyThreshold: number;
  dailyCap: number;
  companyCooldownDays: number;
  activeHoursStart: number;
  activeHoursEnd: number;
  activeDays: number[];
  timezone: string;
  includeCompanies: string;
  excludeCompanies: string;
  includeKeywords: string;
  excludeKeywords: string;
  tailorResume: boolean;
  paused: boolean;
}

const list = (a: string[] | undefined) => (a ?? []).join('\n');
export const parseList = (s: string) => [...new Set(s.split(/[\n,]/).map((x) => x.trim()).filter(Boolean))];

export function toValues(s: AutopilotSettings): Values {
  return {
    mode: s.mode, dryRun: s.dryRun, minMatchScore: s.minMatchScore, autoApplyThreshold: s.autoApplyThreshold,
    dailyCap: s.dailyCap, companyCooldownDays: s.companyCooldownDays, activeHoursStart: s.activeHoursStart,
    activeHoursEnd: s.activeHoursEnd, activeDays: s.activeDays, timezone: s.timezone,
    includeCompanies: list(s.includeCompanies), excludeCompanies: list(s.excludeCompanies),
    includeKeywords: list(s.includeKeywords), excludeKeywords: list(s.excludeKeywords),
    tailorResume: s.tailorResume, paused: s.paused,
  };
}

function toUpdate(v: Values, compact: boolean): AutopilotUpdate {
  const base: AutopilotUpdate = { mode: v.mode, dailyCap: Number(v.dailyCap) };
  if (compact) return base;
  return {
    ...base,
    paused: v.paused,
    dryRun: v.dryRun,
    minMatchScore: Number(v.minMatchScore),
    autoApplyThreshold: Number(v.autoApplyThreshold),
    companyCooldownDays: Number(v.companyCooldownDays),
    activeHoursStart: Number(v.activeHoursStart),
    activeHoursEnd: Number(v.activeHoursEnd),
    activeDays: v.activeDays,
    timezone: v.timezone,
    includeCompanies: parseList(v.includeCompanies),
    excludeCompanies: parseList(v.excludeCompanies),
    includeKeywords: parseList(v.includeKeywords),
    excludeKeywords: parseList(v.excludeKeywords),
    tailorResume: v.tailorResume,
  };
}

/** Only what the user changed, so an old tab can't undo a pause or another setting made elsewhere since it loaded. */
export function changedSettings(v: Values, loaded: AutopilotSettings): AutopilotUpdate {
  const before = toUpdate(toValues(loaded), false);
  return Object.fromEntries(
    Object.entries(toUpdate(v, false)).filter(([k, now]) => JSON.stringify(now) !== JSON.stringify(before[k as keyof AutopilotUpdate])),
  ) as AutopilotUpdate;
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'AM' : 'PM'}`;

export function AutopilotForm({ compact = false, onSaved, submitLabel = 'Save' }: { compact?: boolean; onSaved?: () => void; submitLabel?: string }) {
  const qc = useQueryClient();
  const q = useAutopilot();
  const { register, control, handleSubmit, reset, watch, formState: { errors } } = useForm<Values>({
    defaultValues: {
      mode: 'review', dailyCap: 5, minMatchScore: 60, autoApplyThreshold: 85, companyCooldownDays: 30,
      activeHoursStart: 9, activeHoursEnd: 18, activeDays: [1, 2, 3, 4, 5], timezone: 'UTC',
      dryRun: false, tailorResume: true, paused: false,
      includeCompanies: '', excludeCompanies: '', includeKeywords: '', excludeKeywords: '',
    },
  });

  useEffect(() => {
    if (q.data) reset(compact ? { ...toValues(q.data), mode: "review", dailyCap: Math.min(5, q.data.dailyCap) } : toValues(q.data));
  }, [q.data, reset, compact]);

  const save = useMutation({
    mutationFn: (v: Values) => api.autopilot.update(compact || !q.data ? toUpdate(v, compact) : changedSettings(v, q.data)),
    onSuccess: (d) => {
      qc.setQueryData(keys.autopilot, d);
      toast.success('Autopilot settings saved.');
      onSaved?.();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  const mode = watch('mode');
  const zones = useMemo(() => {
    try {
      return (Intl as unknown as { supportedValuesOf: (k: string) => string[] }).supportedValuesOf('timeZone');
    } catch {
      return ['UTC'];
    }
  }, []);

  if (q.isLoading) return <div className="space-y-3">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;

  const cap = q.data!.limits.dailyCap;
  const num = { valueAsNumber: true } as const;

  return (
    <form onSubmit={handleSubmit((v) => save.mutate(v))} className="space-y-6" noValidate>
      <fieldset>
        <legend className="mb-2 text-sm font-medium">How should we apply?</legend>
        <div className="grid gap-2">
          {MODES.map((m) => (
            <label key={m.id} className={cn('flex cursor-pointer gap-3 rounded-xl border p-3', mode === m.id ? 'border-primary bg-accent' : 'border-border bg-card')}>
              <input type="radio" value={m.id} className="mt-1 size-4 accent-[var(--primary)]" {...register('mode')} />
              <span>
                <span className="block text-sm font-semibold">{m.title}</span>
                <span className="block text-sm text-muted-foreground">{m.body}</span>
              </span>
            </label>
          ))}
        </div>
      </fieldset>

      <Field label="Most applications per day" htmlFor="dailyCap" error={errors.dailyCap?.message} hint={`You can set up to ${cap.max}. LinkedIn Easy Apply has its own, lower limit.`}>
        <Input id="dailyCap" type="number" min={cap.min} max={cap.max} className="max-w-32" aria-invalid={!!errors.dailyCap}
          {...register('dailyCap', { ...num, min: { value: 0, message: 'Enter 0 or more' }, max: { value: cap.max, message: `Your limit is ${cap.max} a day. Enter ${cap.max} or less.` } })} />
      </Field>

      {!compact && (
        <>
          <div className="divide-y divide-border rounded-xl border border-border bg-card px-4">
            <Controller control={control} name="paused" render={({ field }) => (
              <SwitchRow title="Pause autopilot" description="Nothing is sent while paused." checked={field.value} onCheckedChange={field.onChange} />
            )} />
            <Controller control={control} name="dryRun" render={({ field }) => (
              <SwitchRow title="Test mode" description="Go through everything but don’t send. You’ll see what would have been submitted." checked={field.value} onCheckedChange={field.onChange} />
            )} />
            <Controller control={control} name="tailorResume" render={({ field }) => (
              <SwitchRow title="Tailor my resume for each job" description="We adjust wording to fit the role without making things up." checked={field.value} onCheckedChange={field.onChange} />
            )} />
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Lowest match to show you" htmlFor="minMatchScore" hint="Jobs below this are hidden. 0 to 100.">
              <Input id="minMatchScore" type="number" min={0} max={100} {...register('minMatchScore', num)} />
            </Field>
            <Field label="Match needed to send automatically" htmlFor="autoApplyThreshold" hint={mode === 'auto_threshold' ? 'Used by “Auto for strong matches”.' : 'Only used by “Auto for strong matches”.'}>
              <Input id="autoApplyThreshold" type="number" min={0} max={100} {...register('autoApplyThreshold', num)} />
            </Field>
            <Field label="Wait between applications to one company (days)" htmlFor="companyCooldownDays">
              <Input id="companyCooldownDays" type="number" min={0} max={365} {...register('companyCooldownDays', num)} />
            </Field>
            <Field label="Time zone" htmlFor="timezone">
              <Input id="timezone" list="zones" {...register('timezone')} />
              <datalist id="zones">{zones.map((z) => <option key={z} value={z} />)}</datalist>
            </Field>
            <Field label="Start sending at" htmlFor="activeHoursStart">
              <Select id="activeHoursStart" {...register('activeHoursStart', num)}>{HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</Select>
            </Field>
            <Field label="Stop sending at" htmlFor="activeHoursEnd">
              <Select id="activeHoursEnd" {...register('activeHoursEnd', num)}>{HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</Select>
            </Field>
          </div>

          <Controller control={control} name="activeDays" render={({ field }) => (
            <fieldset>
              <legend className="mb-2 text-sm font-medium">Days to send</legend>
              <div className="flex flex-wrap gap-2">
                {DAYS.map(([n, label]) => {
                  const on = field.value.includes(n);
                  return (
                    <button key={n} type="button" aria-pressed={on}
                      onClick={() => {
                        const next = on ? field.value.filter((d) => d !== n) : [...field.value, n].sort();
                        if (next.length) field.onChange(next);
                      }}
                      className={cn('inline-flex min-h-10 min-w-12 items-center justify-center gap-1 rounded-lg border px-3 text-sm font-medium', on ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card')}>
                      {on && <Check className="size-4" aria-hidden />}
                      {label}
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )} />

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <Field label="Only these companies" htmlFor="includeCompanies" hint="One per line. Leave empty for all.">
              <Textarea id="includeCompanies" {...register('includeCompanies')} />
            </Field>
            <Field label="Never these companies" htmlFor="excludeCompanies" hint="One per line.">
              <Textarea id="excludeCompanies" {...register('excludeCompanies')} />
            </Field>
            <Field label="Must mention" htmlFor="includeKeywords" hint="Words a job should include, one per line.">
              <Textarea id="includeKeywords" {...register('includeKeywords')} />
            </Field>
            <Field label="Skip jobs that mention" htmlFor="excludeKeywords" hint="One per line.">
              <Textarea id="excludeKeywords" {...register('excludeKeywords')} />
            </Field>
          </div>
        </>
      )}

      <Button type="submit" loading={save.isPending}>{submitLabel}</Button>
    </form>
  );
}

// re-exported for convenience
export { Switch };
