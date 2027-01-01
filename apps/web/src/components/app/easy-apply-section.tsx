'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type EasyApplyStatus } from '@/lib/api';
import { gapRange, rangeError, toEasyApplyUpdate, toEasyApplyValues, type EasyApplyValues } from '@/lib/automation-controls';
import { errorMessage, keys, useAutopilot } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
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

/** A switch that asks before it turns on, with a warning of its own: a site is likelier to notice than when the user presses. */
export function RiskSwitch({ id, heading = 'This makes a ban more likely', title, description, on, pending, onChange, warning, accept, yes, no }: {
  id: string; heading?: string; title: string; description: string; on: boolean; pending: boolean; onChange: (on: boolean) => void; warning: string; accept: string; yes: string; no: string;
}) {
  const [asking, setAsking] = useState(false);
  const [read, setRead] = useState(false);
  const close = () => {
    setAsking(false);
    setRead(false);
  };
  return (
    <>
      <SwitchRow title={title} description={description} checked={on} disabled={pending} onCheckedChange={(v) => (v ? setAsking(true) : (close(), onChange(false)))} />
      {asking && !on && (
        <div role="group" aria-labelledby={id} className="space-y-3 rounded-xl border border-warning-solid bg-warning-bg p-4 text-sm text-warning">
          <h3 id={id} className="text-base font-semibold">{heading}</h3>
          <p>{warning}</p>
          <label className="flex items-start gap-2 font-medium">
            <input type="checkbox" className="mt-1 size-4" checked={read} onChange={(e) => setRead(e.target.checked)} />
            {accept}
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="button" disabled={!read} loading={pending} onClick={() => onChange(true)}>{yes}</Button>
            <Button type="button" variant="ghost" onClick={close}>{no}</Button>
          </div>
        </div>
      )}
    </>
  );
}

/** The second step: no press for each job. */
function ByItself({ on }: { on: boolean }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (enabled: boolean) => api.easyApply.setAuto(enabled),
    onSuccess: (d) => {
      qc.setQueryData(keys.easyApply, d);
      toast.success(d.auto ? 'Applying by itself is on. Keep Chrome open.' : 'Applying by itself is off.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <div className="space-y-4 border-t border-border pt-4">
      <RiskSwitch
        id="auto-apply-warning"
        title="Apply by itself, and press Submit"
        description="While Chrome is open, the extension goes through the jobs LinkedIn shows you in a tab of its own. It sends Easy Apply forms if every answer is known, and starts the application on the company’s site for other jobs that fit. What needs you goes to your Inbox."
        on={on}
        pending={set.isPending}
        onChange={(v) => set.mutate(v)}
        warning="LinkedIn is likelier to notice an account that applies without anyone pressing. It may restrict or close your account. You won’t see an application before it is sent. We don’t hide that it is automated, and everything stops for a day if LinkedIn shows a check or a warning."
        accept="I understand that I could lose my LinkedIn account, and I want it to apply for me anyway."
        yes="Let it apply"
        no="Keep pressing Submit myself"
      />
    </div>
  );
}

/** What it did while nobody was looking. */
function LastRun({ run }: { run: NonNullable<EasyApplyStatus['lastRun']> }) {
  return (
    <section aria-labelledby="linkedin-last-run" className="text-sm">
      <h3 id="linkedin-last-run" className="font-semibold">Last look through LinkedIn, {timeAgo(run.at)}</h3>
      {run.jobs.length > 0 && (
        <ul className="mt-2 max-w-prose space-y-2">
          {run.jobs.map((j, i) => (
            <li key={i}>
              {j.title}{j.company && ` at ${j.company}`}
              <span className="block text-muted-foreground">{j.why}</span>
            </li>
          ))}
        </ul>
      )}
      {run.note && <p className="mt-2 max-w-prose text-muted-foreground">{run.note}</p>}
    </section>
  );
}

/** Connection requests, and referral messages to people the user knows. */
function WriteToPeople() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.reach, queryFn: api.reach.get });
  const set = useMutation({
    mutationFn: (enabled: boolean) => api.reach.set(enabled),
    onSuccess: (d) => {
      qc.setQueryData(keys.reach, d);
      toast.success(d.enabled ? 'It writes to people by itself now. Keep Chrome open.' : 'It no longer writes to people by itself.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-16" />;
  if (q.isError || !q.data) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const r = q.data;
  return (
    <div className="space-y-4 border-t border-border pt-4">
      <RiskSwitch
        id="reach-warning"
        title="Send connection requests and referral messages by itself"
        description={`For jobs that fit or that you applied to: up to ${r.requestLimit} requests a day to people who work there, and up to ${r.messageLimit} messages a day, with the job link, to people you are already connected to. Nobody gets a second one.`}
        on={r.enabled}
        pending={set.isPending}
        onChange={(v) => set.mutate(v)}
        warning="LinkedIn is likelier to notice an account that writes to people without anyone pressing. It may restrict or close your account. The messages go to real people in your name, and you won’t see them before they are sent. We don’t hide that it is automated, and everything stops for a day if LinkedIn shows a check or a warning."
        accept="I understand that I could lose my LinkedIn account, and I want it to write to people for me anyway."
        yes="Let it write to people"
        no="Keep pressing Send myself"
      />
      {(r.enabled || r.recent.length > 0) && <p className="text-sm text-muted-foreground">Today: {r.requestsToday} of {r.requestLimit} requests, {r.messagesToday} of {r.messageLimit} messages.</p>}
      {r.recent.length > 0 && (
        <ul aria-label="Sent by itself" className="space-y-2 text-sm">
          {r.recent.map((p) => (
            <li key={p.id}>
              {p.kind === 'request' ? 'Request to ' : 'Message to '}
              <a href={p.profileUrl} target="_blank" rel="noopener noreferrer" className="text-primary underline">{p.name}</a>
              {` about ${p.jobTitle} at ${p.company}`}
              {p.state === 'unconfirmed' && '. LinkedIn did not confirm it, so check it there.'}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** `ask` opens with the warning showing. `onTurnedOn` runs once the user has accepted it. */
export function EasyApplySettings({ ask = false, onTurnedOn }: { ask?: boolean; onTurnedOn?: () => void } = {}) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.easyApply, queryFn: api.easyApply.get, refetchInterval: 60_000 });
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
        description={s.auto ? 'On jobs you open yourself, “Fill this form” also presses Submit when every answer is known.' : 'You open a job and ask the extension to fill the form. You check it and press Submit.'}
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
      {s.auto && s.lastRun && <LastRun run={s.lastRun} />}
      {s.enabled && s.available && <WriteToPeople />}
      <Limits enabled={s.enabled} />
    </Card>
  );
}
