'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { ApiError, BYOK_PROVIDERS, optionalApi } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, Skeleton } from '@/components/ui/card';
import { Input, Select } from '@/components/ui/form';
import { timeAgo } from '@/lib/utils';
import { CheckButton } from './check-button';

const PROVIDER_NAME: Record<string, string> = { gemini: 'Google Gemini', anthropic: 'Anthropic Claude', openai: 'OpenAI', groq: 'Groq', openrouter: 'OpenRouter' };

/** Runs a query and reports "missing" when the endpoint isn't deployed (404) so the section can hide. */
function useOptional<T>(key: string[], fn: () => Promise<T>) {
  const q = useQuery({ queryKey: ['optional', ...key], queryFn: fn, retry: false });
  const missing = q.error instanceof ApiError && (q.error.status === 404 || q.error.status === 501);
  return { q, missing };
}

export function Section({ title, description, children, id }: { title: string; description?: string; children: React.ReactNode; id?: string }) {
  return (
    <section id={id} aria-label={title} className="space-y-3">
      <div>
        <h2 className="text-lg font-semibold">{title}</h2>
        {description && <p className="text-sm text-muted-foreground">{description}</p>}
      </div>
      {children}
    </section>
  );
}

export function BillingSection() {
  const { q, missing } = useOptional(['billing'], optionalApi.billing.get);
  const go = useMutation({
    mutationFn: (kind: 'pro' | 'team' | 'portal') => (kind === 'portal' ? optionalApi.billing.portal() : optionalApi.billing.checkout(kind)),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (missing || q.isError) return null;
  if (q.isLoading) return <Skeleton className="h-28" />;
  const b = q.data!;
  const planName = { free: 'Free', pro: 'Pro', team: 'Team' }[b.plan] ?? b.plan;
  return (
    <Section title="Plan" description="Your plan and today’s usage.">
      <Card className="space-y-3 p-4">
        <p className="text-sm">You’re on <strong>{planName}</strong>. {b.usage.applicationsSubmitted} application{b.usage.applicationsSubmitted === 1 ? '' : 's'} sent today
          {b.limits.maxDailyApplications != null && <> of {b.limits.maxDailyApplications} allowed</>}.</p>
        {b.currentPeriodEnd && <p className="text-xs text-muted-foreground">Renews {new Date(b.currentPeriodEnd).toLocaleDateString()}</p>}
        {b.billingEnabled && (
          <div className="flex flex-wrap gap-2">
            {b.plan === 'free' ? (
              <>
                <Button onClick={() => go.mutate('pro')} loading={go.isPending}>Upgrade to Pro</Button>
                <Button variant="outline" onClick={() => go.mutate('team')} disabled={go.isPending}>Team</Button>
              </>
            ) : (
              <Button variant="outline" onClick={() => go.mutate('portal')} loading={go.isPending}>Manage billing</Button>
            )}
          </div>
        )}
      </Card>
    </Section>
  );
}

export function AiKeysSection() {
  const qc = useQueryClient();
  const { q, missing } = useOptional(['ai-keys'], optionalApi.aiKeys.list);
  const [provider, setProvider] = useState<string>(BYOK_PROVIDERS[0]);
  const [key, setKey] = useState('');
  const refresh = () => qc.invalidateQueries({ queryKey: ['optional', 'ai-keys'] });
  const save = useMutation({
    mutationFn: () => optionalApi.aiKeys.set(provider, key.trim()),
    onSuccess: () => { toast.success('Key saved. It’s stored encrypted.'); setKey(''); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (p: string) => optionalApi.aiKeys.remove(p),
    onSuccess: () => { toast('Key removed.'); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (missing || q.isError) return null;
  if (q.isLoading) return <Skeleton className="h-28" />;
  return (
    <Section id="ai-key" title="Your own AI key" description="Optional. Use your own AI account so usage is billed to you. We never show the key again.">
      <Card className="space-y-3 p-4">
        {q.data!.length > 0 && (
          <ul className="space-y-2">
            {q.data!.map((k) => (
              <li key={k.provider} className="space-y-2 text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span>{PROVIDER_NAME[k.provider] ?? k.provider} <span className="text-muted-foreground">ending in {k.hint}</span></span>
                  <Button variant="ghost" size="sm" onClick={() => remove.mutate(k.provider)} disabled={remove.isPending}>Remove</Button>
                </div>
                <CheckButton label="Check that the key works" check={() => optionalApi.aiKeys.check(k.provider)} />
              </li>
            ))}
          </ul>
        )}
        <form className="space-y-2" onSubmit={(e) => { e.preventDefault(); if (key.trim().length >= 16) save.mutate(); else toast.error('That key looks too short.'); }}>
          <label htmlFor="ai-provider" className="block text-sm font-medium">Provider</label>
          <Select id="ai-provider" value={provider} onChange={(e) => setProvider(e.target.value)}>
            {BYOK_PROVIDERS.map((p) => <option key={p} value={p}>{PROVIDER_NAME[p]}</option>)}
          </Select>
          <label htmlFor="ai-key-input" className="block text-sm font-medium">Key</label>
          <Input id="ai-key-input" type="password" autoComplete="off" value={key} onChange={(e) => setKey(e.target.value)} />
          <Button type="submit" loading={save.isPending}>Save key</Button>
        </form>
      </Card>
    </Section>
  );
}

export function ExtensionSection() {
  const qc = useQueryClient();
  const { q, missing } = useOptional(['extension'], optionalApi.extension.devices);
  const [code, setCode] = useState<{ code: string; minutes: number } | null>(null);
  const link = useMutation({
    mutationFn: optionalApi.extension.linkCode,
    onSuccess: (r) => setCode({ code: r.code, minutes: Math.max(1, Math.round(r.expiresInSeconds / 60)) }),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => optionalApi.extension.revoke(id),
    onSuccess: () => { toast('Browser disconnected.'); qc.invalidateQueries({ queryKey: ['optional', 'extension'] }); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (missing || q.isError) return null;
  return (
    <Section id="extension" title="Browser extension" description="Link the QwikApply extension to use your saved answers on any application page.">
      <Card className="space-y-3 p-4">
        <Button onClick={() => link.mutate()} loading={link.isPending}>Link browser extension</Button>
        {code && (
          <div role="status" className="rounded-lg bg-accent p-3 text-accent-foreground">
            <p className="text-sm">Type this code into the extension:</p>
            <p className="my-1 font-mono text-2xl font-bold tracking-[0.3em]" aria-label={`Code ${code.code.split('').join(' ')}`}>{code.code}</p>
            <p className="text-xs">Works for about {code.minutes} minutes, one time only.</p>
          </div>
        )}
        {q.isLoading ? <Skeleton className="h-10" /> : q.data!.length === 0 ? (
          <p className="text-sm text-muted-foreground">No browsers linked yet.</p>
        ) : (
          <ul className="divide-y divide-border">
            {q.data!.map((d) => (
              <li key={d.id} className="flex items-center justify-between gap-2 py-2 text-sm">
                <span>
                  {d.name} <span className="text-muted-foreground">{d.lastSeenAt ? `· seen ${timeAgo(d.lastSeenAt)}` : '· not used yet'}</span>
                </span>
                <Button variant="ghost" size="sm" onClick={() => revoke.mutate(d.id)} disabled={revoke.isPending}>Disconnect</Button>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </Section>
  );
}

export function AccountSection() {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState('');
  const del = useMutation({
    mutationFn: optionalApi.account.delete,
    onSuccess: async () => {
      await fetch('/api/session', { method: 'DELETE' });
      window.location.assign('/login');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Section title="Your data" description="Download everything we hold about you, or delete your account.">
      <Card className="space-y-3 p-4">
        <a href="/backend/account/export" download="qwikapply-export.json" className="inline-flex min-h-10 items-center rounded-lg border border-input px-4 text-sm font-medium hover:bg-muted">
          Download my data
        </a>
        {!confirming ? (
          <div><Button variant="outline" onClick={() => setConfirming(true)}>Delete my account…</Button></div>
        ) : (
          <div className="space-y-2 rounded-lg bg-danger-bg p-3">
            <p className="text-sm text-danger">This permanently deletes your account, resumes and applications. It can’t be undone. Type DELETE to confirm.</p>
            <Input aria-label="Type DELETE to confirm" value={typed} onChange={(e) => setTyped(e.target.value)} />
            <div className="flex gap-2">
              <Button variant="danger" disabled={typed !== 'DELETE'} loading={del.isPending} onClick={() => del.mutate()}>Delete everything</Button>
              <Button variant="ghost" onClick={() => { setConfirming(false); setTyped(''); }}>Cancel</Button>
            </div>
          </div>
        )}
      </Card>
    </Section>
  );
}

