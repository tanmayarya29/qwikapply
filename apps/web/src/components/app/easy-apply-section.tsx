'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/lib/api';
import { gapRange, rangeError, toEasyApplyUpdate, toEasyApplyValues, type EasyApplyValues } from '@/lib/automation-controls';
import { errorMessage, keys, useAutopilot } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { SwitchRow } from '@/components/ui/form';
import { NumberField, useSaveAutopilot } from './automation-controls';

function Warning({ onAccept, onCancel, pending }: { onAccept: () => void; onCancel: () => void; pending: boolean }) {
  const [read, setRead] = useState(false);
  return (
    <div role="group" aria-labelledby="easy-apply-warning" className="space-y-3 rounded-xl border border-warning-solid bg-warning-bg p-4 text-sm text-warning">
      <h3 id="easy-apply-warning" className="text-base font-semibold">LinkedIn does not allow this</h3>
      <p>LinkedIn’s rules ban tools that fill in or automate its site. If LinkedIn notices, it may restrict your account or close it for good. We don’t hide what the extension does, and we can’t get an account back for you.</p>
      <label className="flex items-start gap-2 font-medium">
        <input type="checkbox" className="mt-1 size-4" checked={read} onChange={(e) => setRead(e.target.checked)} />
        I understand that I could lose my LinkedIn account, and I want to use this anyway.
      </label>
      <div className="flex flex-wrap gap-2">
        <Button type="button" disabled={!read} loading={pending} onClick={onAccept}>Turn on Easy Apply</Button>
        <Button type="button" variant="ghost" onClick={onCancel}>Keep it off</Button>
      </div>
    </div>
  );
}

function Limits({ enabled }: { enabled: boolean }) {
  const q = useAutopilot();
  const [draft, setDraft] = useState<EasyApplyValues | null>(null);
  const save = useSaveAutopilot(() => setDraft(null));
  if (!enabled || !q.data) return null;
  const saved = toEasyApplyValues(q.data);
  const v = draft ?? saved;
  const cap = q.data.limits.linkedinDailyCap;
  const gap = gapRange(q.data.limits);
  const bad = !!rangeError(v.dailyCap, cap) || !!rangeError(v.gapMinutes, gap);
  const dirty = JSON.stringify(v) !== JSON.stringify(saved);
  return (
    <form noValidate className="space-y-4 border-t border-border pt-4" onSubmit={(e) => { e.preventDefault(); if (!bad) save.mutate(toEasyApplyUpdate(v)); }}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <NumberField id="easyDailyCap" label="Forms per day" hint={`Your limit for all applications (${q.data.dailyCap} a day) also counts.`} value={v.dailyCap} onChange={(dailyCap) => setDraft({ ...v, dailyCap })} range={cap} />
        <NumberField id="easyGap" label="Minutes between forms" value={v.gapMinutes} onChange={(gapMinutes) => setDraft({ ...v, gapMinutes })} range={gap} />
      </div>
      <SwitchRow title="Only jobs that fit" description="Won’t fill a job that asks for too much experience, or that your lists of companies and words rule out." checked={v.onlyMatching} onCheckedChange={(onlyMatching) => setDraft({ ...v, onlyMatching })} />
      <Button type="submit" loading={save.isPending} disabled={!dirty || bad}>Save</Button>
    </form>
  );
}

/** The second step: no press for each job. It has a warning of its own, because LinkedIn is likelier to notice. */
function ByItself({ on }: { on: boolean }) {
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const [read, setRead] = useState(false);
  const set = useMutation({
    mutationFn: (enabled: boolean) => api.easyApply.setAuto(enabled),
    onSuccess: (d) => {
      qc.setQueryData(keys.easyApply, d);
      setAsking(false);
      setRead(false);
      toast.success(d.auto ? 'Applying by itself is on. Keep Chrome open.' : 'Applying by itself is off.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="space-y-4 border-t border-border pt-4">
      <SwitchRow
        title="Apply by itself, and press Submit"
        description="While Chrome is open, the extension opens jobs that fit in a tab of its own, fills the form and sends it if every answer is known. Questions it can’t answer go to your Inbox."
        checked={on}
        disabled={set.isPending}
        onCheckedChange={(v) => (v ? setAsking(true) : set.mutate(false))}
      />
      {asking && !on && (
        <div role="group" aria-labelledby="auto-apply-warning" className="space-y-3 rounded-xl border border-warning-solid bg-warning-bg p-4 text-sm text-warning">
          <h3 id="auto-apply-warning" className="text-base font-semibold">This makes a ban more likely</h3>
          <p>LinkedIn is likelier to notice an account that applies without anyone pressing. It may restrict or close your account. You won’t see an application before it is sent. We don’t hide that it is automated, and everything stops for a day if LinkedIn shows a check or a warning.</p>
          <label className="flex items-start gap-2 font-medium">
            <input type="checkbox" className="mt-1 size-4" checked={read} onChange={(e) => setRead(e.target.checked)} />
            I understand that I could lose my LinkedIn account, and I want it to apply for me anyway.
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!read} loading={set.isPending} onClick={() => set.mutate(true)}>Let it apply</Button>
            <Button type="button" variant="ghost" onClick={() => setAsking(false)}>Keep pressing Submit myself</Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** `ask` opens with the warning showing. `onTurnedOn` runs once the user has accepted it. */
export function EasyApplySettings({ ask = false, onTurnedOn }: { ask?: boolean; onTurnedOn?: () => void } = {}) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.easyApply, queryFn: api.easyApply.get });
  const [asking, setAsking] = useState(ask);
  const set = useMutation({
    mutationFn: (on: boolean) => api.easyApply.set(on),
    onSuccess: (d) => {
      qc.setQueryData(keys.easyApply, d);
      setAsking(false);
      void qc.invalidateQueries({ queryKey: keys.linkedinDiscover });
      toast.success(d.enabled ? 'Easy Apply is on.' : 'Easy Apply is off.');
      if (d.enabled) onTurnedOn?.();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-28" />;
  if (q.isError || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const s = q.data;
  return (
    <Card className="space-y-4 p-4">
      <SwitchRow
        title="Fill LinkedIn Easy Apply forms"
        description={s.auto ? 'On jobs you open yourself, press “Fill this form”.' : 'You open a job and ask the extension to fill the form. You check it and press Submit.'}
        checked={s.enabled}
        disabled={set.isPending || (!s.enabled && !s.available)}
        onCheckedChange={(on) => (on ? setAsking(true) : set.mutate(false))}
      />
      {!s.available && <p role="status" className="text-sm text-warning">We have switched Easy Apply off for everyone for now.</p>}
      {asking && !s.enabled && <Warning pending={set.isPending} onAccept={() => set.mutate(true)} onCancel={() => setAsking(false)} />}
      {s.enabled && s.available && (
        <p className="text-sm text-muted-foreground" role="status">
          {s.startedToday} of {s.dailyLimit} forms used today.{' '}
          {s.code === 'held' && s.reason}{' '}
          It works through the <Link href="/connections#extension" className="text-primary underline">browser extension</Link>.
        </p>
      )}
      {s.enabled && s.available && <ByItself on={s.auto} />}
      <Limits enabled={s.enabled} />
    </Card>
  );
}
