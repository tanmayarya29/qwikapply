'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type NotificationSettings } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Field, Input, Select, SwitchRow } from '@/components/ui/form';
import { disablePush, enablePush, pushSupport } from '@/lib/push';
import { Section } from './optional-sections';
import { CheckButton } from './check-button';
import { ConfirmDialog } from './confirm-dialog';

export function useTelegramStatus(pollMs: number | false = false) {
  return useQuery({ queryKey: keys.telegram, queryFn: api.telegram.poll, refetchInterval: pollMs });
}

/** Connect Telegram with a one-time link to the bot, see whether it's linked, and disconnect. */
export function TelegramSection() {
  const qc = useQueryClient();
  const [link, setLink] = useState<{ url: string } | null>(null);
  const status = useTelegramStatus(link ? 4000 : false);
  const linked = !!status.data?.linked;
  const [confirm, setConfirm] = useState(false);

  const connect = useMutation({
    mutationFn: api.telegram.status,
    onSuccess: (d) => {
      if (d.linked) return qc.invalidateQueries({ queryKey: keys.telegram });
      if (!d.botUsername || !d.linkToken) return toast.error('We couldn’t reach the Telegram bot. Try again in a minute.');
      setLink({ url: `https://t.me/${encodeURIComponent(d.botUsername)}?start=${encodeURIComponent(d.linkToken)}` });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const unlink = useMutation({
    mutationFn: api.telegram.unlink,
    onSuccess: () => {
      setConfirm(false);
      setLink(null);
      toast('Telegram disconnected.');
      qc.invalidateQueries({ queryKey: keys.telegram });
      qc.invalidateQueries({ queryKey: keys.notifSettings });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const showLink = link && !linked;
  const ready = !!status.data?.botUsername;
  const canSetUp = !!status.data?.canSetUp;
  const state = status.isLoading
    ? 'Checking…'
    : status.isError
      ? 'We couldn’t check Telegram just now.'
      : linked
        ? ready ? 'Connected. We can message you here.' : 'Linked, but this server has no working Telegram bot, so messages don’t go out.'
        : ready
          ? 'Not connected. Get alerts in Telegram.'
          : canSetUp
            ? 'Needs a bot first. It takes about a minute, once.'
            : 'Not available on this server yet. Its owner needs to add a bot.';

  return (
    <Section id="telegram" title="Telegram" description="Get alerts and answer questions from your phone.">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm">{state}</p>
          </div>
          {linked ? (
            <Button variant="outline" onClick={() => setConfirm(true)}>Disconnect</Button>
          ) : ready ? (
            <Button onClick={() => connect.mutate()} loading={connect.isPending}>Connect Telegram</Button>
          ) : null}
        </div>
        {status.data && !ready && canSetUp && <BotSetup onReady={() => { void qc.invalidateQueries({ queryKey: keys.telegram }); if (!linked) connect.mutate(); }} />}
        {status.data?.usedElsewhere && (
          <p role="alert" className="text-sm text-danger">Another program is using this bot, so it can’t answer here. Stop that program, or make a new bot.</p>
        )}
        {linked && ready && <CheckButton label="Send me a test message" check={api.telegram.check} />}
        {showLink && (
          <div role="status" className="rounded-lg bg-accent p-3 text-sm text-accent-foreground">
            <ol className="list-decimal space-y-1 pl-5">
              <li><a className="font-medium underline" href={link.url} target="_blank" rel="noopener noreferrer">Open Telegram<span className="sr-only"> (opens in a new tab)</span></a></li>
              <li>Press Start in the chat with our bot.</li>
              <li>Come back here. This page updates by itself. The link works once, for 15 minutes.</li>
            </ol>
          </div>
        )}
      </Card>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Disconnect Telegram?"
        description="We’ll stop sending you messages there. You can connect again any time."
        confirmLabel="Disconnect"
        loading={unlink.isPending}
        onConfirm={() => unlink.mutate()}
      />
    </Section>
  );
}

/** The owner of an install makes the bot once, with Telegram's own BotFather. */
function BotSetup({ onReady }: { onReady: () => void }) {
  const [token, setToken] = useState('');
  const save = useMutation({
    mutationFn: () => api.telegram.setBot(token),
    onSuccess: (d) => { setToken(''); toast.success(`Bot @${d.botUsername} is ready.`); onReady(); },
  });
  return (
    <form className="space-y-3 border-t border-border pt-3" noValidate onSubmit={(e) => { e.preventDefault(); if (token.trim()) save.mutate(); }}>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li><a className="text-primary underline" href="https://t.me/BotFather?start=newbot" target="_blank" rel="noopener noreferrer">Open BotFather<span className="sr-only"> (opens in a new tab)</span></a> in Telegram and send it /newbot.</li>
        <li>Choose any name, then a username that ends in “bot”.</li>
        <li>Copy the token it gives you and paste it here.</li>
      </ol>
      <Field label="Bot token" htmlFor="tg-token" error={save.isError ? errorMessage(save.error) : undefined} hint="Stored encrypted. We never show it again.">
        <Input id="tg-token" type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} />
      </Field>
      <Button type="submit" loading={save.isPending} disabled={!token.trim()}>Save bot</Button>
    </form>
  );
}

const HOURS = Array.from({ length: 24 }, (_, i) => i);
const hourLabel = (h: number) => `${h % 12 === 0 ? 12 : h % 12}:00 ${h < 12 ? 'AM' : 'PM'}`;

function BrowserNotificationsRow({ enabled }: { enabled: boolean }) {
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const support = pushSupport();
  const refresh = () => qc.invalidateQueries({ queryKey: keys.notifSettings });
  if (support === 'unsupported') {
    return <p className="py-3 text-sm text-muted-foreground">Browser notifications are not supported in this browser.</p>;
  }
  const run = async (fn: () => Promise<void>) => {
    setBusy(true);
    try { await fn(); await refresh(); } catch (e) { toast.error(errorMessage(e)); } finally { setBusy(false); }
  };
  return (
    <div className="flex items-center justify-between gap-3 py-3">
      <div>
        <p className="text-sm font-medium">Browser notifications</p>
        <p className="text-xs text-muted-foreground">
          {support === 'denied' ? 'Blocked in your browser settings. Allow notifications for this site to enable.' : 'Get alerts on this device even when QwikApply is closed.'}
        </p>
      </div>
      {enabled && support === 'granted' ? (
        <Button variant="outline" disabled={busy} onClick={() => run(disablePush)}>Turn off</Button>
      ) : (
        <Button
          disabled={busy || support === 'denied'}
          onClick={() => run(async () => {
            const r = await enablePush();
            if (r === 'denied') toast.error('Permission was not granted.');
            else if (r === 'unavailable') toast.error('Browser notifications are not configured on this server.');
            else toast.success('Browser notifications enabled.');
          })}
        >
          Enable browser notifications
        </Button>
      )}
    </div>
  );
}

export function NotificationSettingsSection() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.notifSettings, queryFn: api.notifications.settings });
  const tg = useTelegramStatus();
  const tgLinked = !!tg.data?.linked;
  const save = useMutation({
    mutationFn: (d: Partial<NotificationSettings>) => api.notifications.updateSettings(d),
    onSuccess: (d) => { qc.setQueryData(keys.notifSettings, d); toast.success('Saved.'); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (q.isLoading) return <Skeleton className="h-40" />;
  if (q.isError) return <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />;
  const s = q.data!;
  const quiet = s.quietStart != null && s.quietEnd != null;
  return (
    <Section title="Notifications" description="How we keep you posted.">
      <Card className="divide-y divide-border px-4">
        <SwitchRow title="In the app" checked={s.inApp} onCheckedChange={(v) => save.mutate({ inApp: v })} />
        <SwitchRow title="Email" checked={s.email} onCheckedChange={(v) => save.mutate({ email: v })} />
        <SwitchRow
          title="Telegram"
          description={tgLinked ? undefined : 'Connect Telegram on the Connections page to turn this on.'}
          checked={s.telegram && tgLinked}
          disabled={!tgLinked}
          onCheckedChange={(v) => save.mutate({ telegram: v })}
        />
        <BrowserNotificationsRow enabled={s.push} />
        <SwitchRow title="One daily summary instead of instant alerts" description="Questions and CAPTCHAs that hold an application up still reach you on Telegram right away." checked={s.digest === 'daily'} onCheckedChange={(v) => save.mutate({ digest: v ? 'daily' : 'instant' })} />
        <div className="space-y-2 py-3">
          <SwitchRow title="Quiet hours" description="No email or Telegram during these hours." checked={quiet} onCheckedChange={(v) => save.mutate(v ? { quietStart: 22, quietEnd: 7 } : { quietStart: null, quietEnd: null })} />
          {quiet && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <label htmlFor="qs">From</label>
              <Select id="qs" className="w-auto" value={s.quietStart ?? 22} onChange={(e) => save.mutate({ quietStart: Number(e.target.value) })}>{HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</Select>
              <label htmlFor="qe">to</label>
              <Select id="qe" className="w-auto" value={s.quietEnd ?? 7} onChange={(e) => save.mutate({ quietEnd: Number(e.target.value) })}>{HOURS.map((h) => <option key={h} value={h}>{hourLabel(h)}</option>)}</Select>
            </div>
          )}
        </div>
      </Card>
    </Section>
  );
}

export function GmailSection() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: keys.gmail, queryFn: api.gmail.status });
  const [flash] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const p = new URLSearchParams(window.location.search);
    return p.get('gmailLinked') ? 'Gmail connected.' : p.get('gmailError') ? 'Google didn’t finish connecting Gmail. Try again, or use an app password.' : null;
  });
  const [form, setForm] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: keys.gmail });
    void qc.invalidateQueries({ queryKey: keys.recruiterEmailSettings });
  };
  const google = useMutation({
    mutationFn: () => api.gmail.auth(),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const off = useMutation({
    mutationFn: api.gmail.disconnect,
    onSuccess: () => { setConfirm(false); toast('Gmail disconnected.'); refresh(); },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const connected = !!q.data?.configured;
  const viaGoogle = !!q.data?.googleSignIn;
  // Without Google sign-in the app password is the only way, so its form is already open.
  const showForm = !!q.data && (form || (!connected && !viaGoogle));

  return (
    <Section id="email" title="Email" description="Connect Gmail so we can read sign-in codes, what employers answer to your applications, and the job alerts that LinkedIn, Indeed, Instahyre, Naukri and Foundit email you.">
      <Card className="space-y-3 p-4">
        {q.isError ? (
          <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0 text-sm">
              <p className="break-words">{q.isLoading ? 'Checking…' : connected ? <>Connected as <strong>{q.data!.email}</strong></> : 'Not connected'}</p>
              {flash && <p role="status" className="text-muted-foreground">{flash}</p>}
            </div>
            <div className="flex flex-wrap gap-2">
              {viaGoogle && <Button variant={connected ? 'outline' : 'primary'} onClick={() => google.mutate()} loading={google.isPending}>{connected ? 'Reconnect with Google' : 'Sign in with Google'}</Button>}
              {q.data && !showForm && <Button variant="outline" onClick={() => setForm(true)}>{connected ? 'Change app password' : 'Use an app password'}</Button>}
              {connected && <Button variant="outline" onClick={() => setConfirm(true)}>Disconnect</Button>}
            </div>
          </div>
        )}
        {connected && !showForm && <><CheckButton label="Check that Gmail works" check={api.gmail.check} /><CheckButton label="Send me a test email" check={api.gmail.sendTest} /></>}
        {showForm && <AppPasswordForm email={q.data?.email ?? ''} onDone={() => { setForm(false); refresh(); }} onCancel={connected || viaGoogle ? () => setForm(false) : undefined} />}
      </Card>
      <ConfirmDialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Disconnect Gmail?"
        description="We’ll stop reading codes and job alerts, and stop sending from this address. You can connect again any time."
        confirmLabel="Disconnect"
        loading={off.isPending}
        onConfirm={() => off.mutate()}
      />
    </Section>
  );
}

function AppPasswordForm({ email: saved, onDone, onCancel }: { email: string; onDone: () => void; onCancel?: () => void }) {
  const [email, setEmail] = useState(saved);
  const [password, setPassword] = useState('');
  const save = useMutation({
    mutationFn: () => api.gmail.appPassword(email.trim(), password),
    onSuccess: () => { setPassword(''); toast.success('Gmail connected.'); onDone(); },
  });
  const link = 'text-primary underline';
  return (
    <form className="space-y-3 border-t border-border pt-3" noValidate onSubmit={(e) => { e.preventDefault(); if (email.trim() && password.trim()) save.mutate(); }}>
      <p className="text-sm">Google gives you a separate 16-letter password for one app. Your normal password stays private, and you can cancel this one at any time.</p>
      <ol className="list-decimal space-y-1 pl-5 text-sm">
        <li>Open <a className={link} href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">Google app passwords<span className="sr-only"> (opens in a new tab)</span></a>. If Google says it isn’t available, turn on <a className={link} href="https://myaccount.google.com/signinoptions/two-step-verification" target="_blank" rel="noopener noreferrer">2-Step Verification<span className="sr-only"> (opens in a new tab)</span></a> first.</li>
        <li>Name it QwikApply and press Create.</li>
        <li>Copy the 16 letters and paste them here.</li>
      </ol>
      <Field label="Gmail address" htmlFor="gmail-address">
        <Input id="gmail-address" type="email" autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
      </Field>
      <Field label="App password" htmlFor="gmail-app-password" hint="Stored encrypted. It lets us read your mail for codes, employers’ answers and job alerts. Recruiter emails have their own switch." error={save.isError ? errorMessage(save.error) : undefined}>
        <Input id="gmail-app-password" type="password" autoComplete="off" value={password} onChange={(e) => setPassword(e.target.value)} />
      </Field>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" loading={save.isPending} disabled={!email.trim() || !password.trim()}>Connect Gmail</Button>
        {onCancel && <Button variant="ghost" onClick={onCancel}>Cancel</Button>}
      </div>
    </form>
  );
}
