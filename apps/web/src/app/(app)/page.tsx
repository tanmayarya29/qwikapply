'use client';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { AlertCircle, BarChart3, Bell, CheckCircle2, Clock, Hourglass, Inbox, MessagesSquare, Percent, Sparkles, Trophy, XCircle } from 'lucide-react';
import { shortLocation } from '@/lib/application-view';
import { api, type AppNotification } from '@/lib/api';
import { errorMessage, keys, useAutopilot, useAutopilotToggle, useInboxCounts, useStats } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Card, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Switch } from '@/components/ui/form';
import { offerRate } from '@/lib/stats';
import { AiWaiting } from '@/components/app/ai-waiting';
import { ScoreBadge } from '@/components/app/score-badge';
import { WhoCanApplyBadges } from '@/components/app/who-can-apply';

function Counter({ label, value, href, icon: Icon, loading, highlight }: {
  label: string; value: number | string | undefined; href: string; icon: React.ComponentType<{ className?: string }>; loading: boolean; highlight?: boolean;
}) {
  return (
    <Link href={href} className="block">
      <Card className={`p-4 transition-colors hover:bg-muted ${highlight ? 'border-warning' : ''}`}>
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Icon className="size-4" aria-hidden />
          {label}
        </div>
        {loading ? <Skeleton className="mt-2 h-9 w-12" /> : <div className="mt-1 text-3xl font-bold tabular-nums">{value ?? 0}</div>}
      </Card>
    </Link>
  );
}

const KIND_ICON: Record<AppNotification['kind'], React.ComponentType<{ className?: string }>> = {
  applied: CheckCircle2,
  needs_input: Inbox,
  failed: XCircle,
  interview: Sparkles,
  digest: Bell,
  info: AlertCircle,
};

export default function HomePage() {
  const qc = useQueryClient();
  const stats = useStats();
  const counts = useInboxCounts();
  const autopilot = useAutopilot();
  const toggle = useAutopilotToggle();
  const top = useQuery({ queryKey: keys.feedTop, queryFn: () => api.jobs.feed({ status: 'matched', limit: 20 }) });
  const feed = useQuery({ queryKey: [...keys.notifications, 'home'], queryFn: () => api.notifications.list({ limit: 12 }) });

  const topMatches = (top.data?.items ?? []).slice(0, 3);
  const unread = feed.data?.items.filter((n) => !n.readAt).length ?? 0;

  const markRead = useMutation({
    mutationFn: () => api.notifications.markRead({ all: true }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.notifications }),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const on = autopilot.data ? !autopilot.data.paused : false;

  return (
    <>
      <PageHeader title="Home" description="Here’s what QwikApply has been up to." />

      <Card className="mb-4 flex items-center justify-between gap-4 p-4">
        <div className="min-w-0">
          <p className="font-semibold">{autopilot.isLoading ? 'Autopilot' : on ? 'Autopilot is on' : 'Autopilot is paused'}</p>
          <p className="text-sm text-muted-foreground">
            {autopilot.isError
              ? 'We couldn’t load this setting.'
              : on
                ? autopilot.data?.mode === 'review'
                  ? `You approve each application. Up to ${autopilot.data?.dailyCap ?? 0} a day.`
                  : `Applying for you, up to ${autopilot.data?.dailyCap ?? 0} a day.`
                : 'Nothing will be sent until you turn it back on.'}
          </p>
          {autopilot.data && stats.data && (
            <p className="mt-1 text-sm tabular-nums"><span className="font-medium">{stats.data.todayApplied} of {autopilot.data.dailyCap} sent today</span> <Link href="/agents" className="ml-2 text-primary underline">See what each agent is doing</Link></p>
          )}
          {on && <AiWaiting />}
        </div>
        {autopilot.isLoading ? (
          <Skeleton className="h-7 w-12" />
        ) : (
          <Switch checked={on} onCheckedChange={(v) => toggle.mutate(v)} disabled={toggle.isPending || autopilot.isError} label="Autopilot" />
        )}
      </Card>

      <div className="mb-8 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <Counter label="Applied" value={stats.data?.applied} href="/applications" icon={CheckCircle2} loading={stats.isLoading} />
        <Counter label="In progress" value={stats.data?.inProgress} href="/applications" icon={Hourglass} loading={stats.isLoading} />
        <Counter label="Needs you" value={counts.data?.total} href="/inbox" icon={Inbox} loading={counts.isLoading} highlight={(counts.data?.total ?? 0) > 0} />
        <Counter label="Interviews" value={stats.data?.interviews} href="/applications" icon={MessagesSquare} loading={stats.isLoading} />
        <Counter label="Offers" value={stats.data?.offers} href="/applications" icon={Trophy} loading={stats.isLoading} />
        <Counter label="Offer rate" value={offerRate(stats.data?.offers, stats.data?.applied)} href="/insights" icon={Percent} loading={stats.isLoading} />
      </div>

      <section aria-labelledby="top-matches" className="mb-8">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="top-matches" className="text-lg font-semibold">Top matches</h2>
          <Link href="/jobs" className="text-sm text-primary underline">See all jobs</Link>
        </div>
        {top.isLoading ? (
          <Skeleton className="h-20" />
        ) : top.isError ? (
          <ErrorState message="We couldn’t load your matches." onRetry={() => top.refetch()} />
        ) : topMatches.length === 0 ? (
          <Card className="p-4 text-sm text-muted-foreground">No matches yet. Follow a few companies and we’ll find jobs that fit.</Card>
        ) : (
          <ul className="space-y-2">
            {topMatches.map((m) => (
              <li key={m.id}>
                <Link href="/jobs" className="block">
                  <Card className="flex items-center gap-3 p-3 transition-colors hover:bg-muted">
                    <ScoreBadge score={m.matchScore} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium">{m.job.title}</p>
                      <p className="truncate text-xs text-muted-foreground">{[m.job.company.name, m.job.location && shortLocation(m.job.location)].filter(Boolean).join(' · ')}</p>
                      <p className="mt-1 flex flex-wrap gap-2 empty:hidden"><WhoCanApplyBadges job={{ visa: m.job.visa }} /></p>
                    </div>
                  </Card>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>

      <Link href="/insights" className="mb-8 block">
        <Card className="flex items-center gap-3 p-4 transition-colors hover:bg-muted">
          <BarChart3 className="size-5 text-primary" aria-hidden />
          <div className="min-w-0">
            <p className="font-semibold">Insights</p>
            <p className="text-sm text-muted-foreground">See response rates and what’s working.</p>
          </div>
        </Card>
      </Link>

      <section aria-labelledby="activity">
        <div className="mb-3 flex items-center justify-between">
          <h2 id="activity" className="text-lg font-semibold">Recent activity</h2>
          {unread > 0 && (
            <Button variant="ghost" size="sm" loading={markRead.isPending} onClick={() => markRead.mutate()}>
              Mark all as read
            </Button>
          )}
        </div>
        {feed.isLoading ? (
          <div className="space-y-2">{[0, 1, 2].map((i) => <Skeleton key={i} className="h-16" />)}</div>
        ) : feed.isError ? (
          <ErrorState message="We couldn’t load your activity." onRetry={() => feed.refetch()} />
        ) : feed.data!.items.length === 0 ? (
          <EmptyState
            icon={Clock}
            title="Nothing yet"
            description="Follow a few companies and we’ll start finding jobs. Updates show up here."
            action={<Link href="/settings"><Button variant="outline">Follow companies</Button></Link>}
          />
        ) : (
          <ul className="space-y-2">
            {feed.data!.items.map((n) => {
              const Icon = KIND_ICON[n.kind] ?? Bell;
              const href = n.link && n.link.startsWith('/') && !n.link.startsWith('//') ? n.link : null;
              const body = (
                <Card className={`flex gap-3 p-3 ${n.readAt ? '' : 'border-primary/50'}`}>
                  <Icon className="mt-0.5 size-5 shrink-0 text-primary" aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium">{n.title}</p>
                    {n.body && <p className="text-sm text-muted-foreground">{n.body}</p>}
                  </div>
                  <time dateTime={n.createdAt} className="shrink-0 text-xs text-muted-foreground">{timeAgo(n.createdAt)}</time>
                </Card>
              );
              return <li key={n.id}>{href ? <Link href={href}>{body}</Link> : body}</li>;
            })}
          </ul>
        )}
      </section>
    </>
  );
}
