'use client';
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type NotificationSettings } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { Button } from '@/components/ui/button';
import { Card, ErrorState, Skeleton } from '@/components/ui/card';
import { Select, SwitchRow } from '@/components/ui/form';
import { disablePush, enablePush, pushSupport } from '@/lib/push';
import { Section } from './optional-sections';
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
      if (!d.botUsername || !d.linkToken) return toast.error('Telegram isn’t set up on this server yet.');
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

  return (
    <Section title="Connections" description="Link other apps so we can reach you.">
      <Card className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-medium">Telegram</p>
            <p className="text-xs text-muted-foreground">
              {status.isLoading ? 'Checking…' : linked ? 'Connected. We can message you here.' : 'Not connected. Get alerts and quick answers in Telegram.'}
            </p>
          </div>
          {linked ? (
            <Button variant="outline" onClick={() => setConfirm(true)}>Disconnect</Button>
          ) : (
            <Button onClick={() => connect.mutate()} loading={connect.isPending} disabled={status.isLoading}>Connect Telegram</Button>
          )}
        </div>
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
          description={tgLinked ? undefined : 'Connect Telegram under Connections below to turn this on.'}
          checked={s.telegram && tgLinked}
          disabled={!tgLinked}
          onCheckedChange={(v) => save.mutate({ telegram: v })}
        />
        <BrowserNotificationsRow enabled={s.push} />
        <SwitchRow title="One daily summary instead of instant alerts" checked={s.digest === 'daily'} onCheckedChange={(v) => save.mutate({ digest: v ? 'daily' : 'instant' })} />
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
  const q = useQuery({ queryKey: keys.gmail, queryFn: api.gmail.status });
  const [flash] = useState<string | null>(() => {
    if (typeof window === 'undefined') return null;
    const p = new URLSearchParams(window.location.search);
    return p.get('gmailLinked') ? 'Gmail connected.' : p.get('gmailError') ? 'We couldn’t connect Gmail. Please try again.' : null;
  });
  const connect = useMutation({
    mutationFn: api.gmail.auth,
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Section title="Email" description="Connect Gmail so we can read sign-in codes, confirmations, and the job alerts LinkedIn and Indeed email you.">
      <Card className="flex flex-wrap items-center justify-between gap-3 p-4">
        <p className="text-sm">
          {q.isLoading ? 'Checking…' : q.data?.configured ? <>Connected as <strong>{q.data.email}</strong></> : 'Not connected'}
          {flash && <span role="status" className="ml-2 text-muted-foreground">{flash}</span>}
        </p>
        <Button variant={q.data?.configured ? 'outline' : 'primary'} onClick={() => connect.mutate()} loading={connect.isPending}>
          {q.data?.configured ? 'Reconnect Gmail' : 'Connect Gmail'}
        </Button>
      </Card>
    </Section>
  );
}
