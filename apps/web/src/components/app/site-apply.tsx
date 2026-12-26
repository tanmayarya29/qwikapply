'use client';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api, type SiteApplyStatus } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Card } from '@/components/ui/card';
import { RiskSwitch } from './easy-apply-section';

/** The sites this account may apply on in its own browser. Empty for everyone else. */
export function useSiteApply(site: string): SiteApplyStatus | undefined {
  const q = useQuery({ queryKey: keys.siteApply, queryFn: api.siteApply.get, refetchInterval: 60_000 });
  return q.data?.find((s) => s.site === site && s.available);
}

/** What the browser last saw, and what the user does next. */
export function signInText(s: SiteApplyStatus, label: string): string {
  if (s.signedIn === null) return `Not connected yet. In Chrome, press the QwikApply icon, then “Connect ${label}”, then “Allow”, and open ${label} once.`;
  if (!s.signedIn) return `You’re signed out of ${label} in Chrome. Sign in there to go on.`;
  return `Connected. You’re signed in to ${label} in Chrome, last seen ${timeAgo(s.checkedAt!)}.`;
}

export function SiteApply({ status: s, label }: { status: SiteApplyStatus; label: string }) {
  const qc = useQueryClient();
  const set = useMutation({
    mutationFn: (enabled: boolean) => api.siteApply.set(s.site, enabled),
    onSuccess: (all, enabled) => {
      qc.setQueryData(keys.siteApply, all);
      toast.success(enabled ? `Applying on ${label} is on. Keep Chrome open.` : `Applying on ${label} is off.`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  return (
    <Card className="space-y-4 p-4">
      <p className="max-w-prose text-sm">
        {signInText(s, label)} {s.signedIn === null && <>No QwikApply icon? <Link href="/connections#extension" className="text-primary underline">Link the browser extension</Link> first.</>}
      </p>
      <RiskSwitch
        id={`${s.site}-warning`}
        heading={`${label} does not allow this`}
        title={`Apply on ${label} by itself`}
        description={`While Chrome is open, the extension looks through the jobs ${label} recommends and your saved searches there, in a tab of its own, and applies to the ones that fit. At most ${s.dailyLimit} a day.`}
        on={s.enabled}
        pending={set.isPending}
        onChange={(v) => set.mutate(v)}
        warning={`${label}’s terms ban tools that use its site for you. If ${label} notices, it may block your account. You won’t see an application before it is sent. We don’t hide that it is automated, and it stops for a day if ${label} shows a check or a warning.`}
        accept={`I understand that I could lose my ${label} account, and I want it to apply for me anyway.`}
        yes="Let it apply"
        no="Keep it off"
      />
      {s.enabled && <p role="status" className="text-sm text-muted-foreground">{s.startedToday} of {s.dailyLimit} today. {s.reason}</p>}
    </Card>
  );
}
