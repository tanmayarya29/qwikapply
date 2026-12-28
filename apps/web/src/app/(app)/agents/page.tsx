'use client';
import { useState } from 'react';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, ArrowRight, Mail, Network, RefreshCw, Search, Send, Users } from 'lucide-react';
import { toast } from 'sonner';
import { api, type AgentActivityEntry, type AgentStatus } from '@/lib/api';
import { platformLabel } from '@/lib/application-view';
import { errorMessage, keys } from '@/lib/queries';
import { cn, timeAgo } from '@/lib/utils';
import { Badge, Card, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Switch, Select } from '@/components/ui/form';
import { onTabListKeyDown } from '@/components/ui/tablist';

const ABOUT: Record<string, { name: string; job: string; icon: React.ComponentType<{ className?: string }> }> = {
  finder: { name: 'Job finder', job: 'Finds new jobs and scores how well they fit you', icon: Search },
  applier: { name: 'Applier', job: 'Fills in application forms and sends them', icon: Send },
  referrals: { name: 'Referrals', job: 'Emails hiring teams from your Gmail and follows up', icon: Users },
  linkedin: { name: 'LinkedIn', job: 'Writes connection and referral messages, and fills Easy Apply', icon: Network },
  mail: { name: 'Mail reader', job: 'Reads job alerts and answers in your Gmail', icon: Mail },
};

function Agent({ agent }: { agent: AgentStatus }) {
  const qc = useQueryClient();
  const about = ABOUT[agent.key];
  const toggle = useMutation({
    mutationFn: (paused: boolean) => api.team.setPaused(agent.key, paused),
    onSuccess: (saved) => {
      qc.setQueryData<AgentStatus[]>(keys.team, (all) => all?.map((a) => (a.key === saved.key ? saved : a)));
      void qc.invalidateQueries({ queryKey: keys.autopilot });
      void qc.invalidateQueries({ queryKey: [...keys.team, 'lanes'] });
      toast.success(saved.paused ? `${about.name} is paused.` : `${about.name} is on.`);
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!about) return null;
  const Icon = about.icon;
  const paused = toggle.isPending ? !!toggle.variables : agent.paused;
  return (
    <li className="grid gap-x-6 gap-y-3 p-4 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)_auto]">
      <div className="flex min-w-0 gap-3">
        <Icon className={`mt-0.5 size-5 shrink-0 ${paused ? 'text-muted-foreground' : 'text-primary'}`} aria-hidden />
        <div className="min-w-0">
          <h2 className="font-semibold">{about.name}</h2>
          <p className="text-sm text-muted-foreground">{about.job}</p>
        </div>
      </div>
      <div className="min-w-0 space-y-1 text-sm">
        <p className={agent.working && !paused ? 'font-medium text-primary' : undefined}>{agent.doing}</p>
        {agent.did.map((d) => <p key={d} className="text-muted-foreground">In the last day: {d[0].toLowerCase() + d.slice(1)}.</p>)}
        {agent.failed && !paused && <p className="text-danger">Its last run didn’t finish. It tries again by itself.</p>}
        {!paused && agent.needs.map((need) => (
          <p key={need.text}><Link href={need.link} className="inline-flex items-center gap-1 font-medium text-primary underline">{need.text}<ArrowRight className="size-4" aria-hidden /></Link></p>
        ))}
        {agent.lastRunAt && <p className="text-xs text-muted-foreground">Last run {timeAgo(agent.lastRunAt)}</p>}
      </div>
      <div className="row-start-1 justify-self-end max-md:col-start-2 md:col-start-3">
        <Switch checked={!paused} disabled={toggle.isPending} onCheckedChange={(on) => toggle.mutate(!on)} label={`${about.name} on`} />
      </div>
    </li>
  );
}

const LANE_BADGE: Record<'active' | 'paused' | 'held' | 'idle', string> = {
  active: 'bg-primary/10 text-primary',
  idle: 'bg-muted text-muted-foreground',
  paused: 'bg-muted text-muted-foreground',
  held: 'bg-danger/10 text-danger',
};

const SOURCE_TABS: { id: 'all' | 'timeline' | 'automation' | 'audit'; label: string }[] = [
  { id: 'all', label: 'All events' },
  { id: 'timeline', label: 'Applications' },
  { id: 'automation', label: 'Automation' },
  { id: 'audit', label: 'Audit log' },
];

const statusTone = (s: string): 'success' | 'danger' | 'info' | 'neutral' => {
  if (/submitted|offered|ok|success|complete|applied/i.test(s)) return 'success';
  if (/fail|error|warn|hold|reject/i.test(s)) return 'danger';
  if (/apply|fill|navig|queue|start/i.test(s)) return 'info';
  return 'neutral';
};

function ActivityRow({ entry }: { entry: AgentActivityEntry }) {
  return (
    <li className="grid gap-2 p-3 text-sm md:grid-cols-[120px_minmax(0,1fr)_auto] md:items-start">
      <div className="space-y-0.5 text-xs text-muted-foreground">
        <p className="tabular-nums">{timeAgo(entry.at)}</p>
        <p className="font-medium text-foreground">{entry.agent}</p>
      </div>
      <div className="min-w-0 space-y-1">
        <p className="font-medium break-words">{entry.title}</p>
        {entry.detail && <p className="text-xs text-muted-foreground break-words">{entry.detail}</p>}
      </div>
      <div className="flex flex-wrap items-center gap-1.5 md:justify-end">
        {entry.platform && (
          <Link href={`/applications?platform=${encodeURIComponent(entry.platform)}`}>
            <Badge tone="neutral">{platformLabel(entry.platform)}</Badge>
          </Link>
        )}
        <Badge tone={statusTone(entry.status)}>{entry.status.replace(/_/g, ' ')}</Badge>
      </div>
    </li>
  );
}

function ActivityPanel() {
  const [source, setSource] = useState<'all' | 'timeline' | 'automation' | 'audit'>('all');
  const [platform, setPlatform] = useState<string>('all');
  const q = useQuery({
    queryKey: [...keys.team, 'activity', source, platform],
    queryFn: () => api.team.activity({ source: source === 'all' ? undefined : source, platform: platform === 'all' ? undefined : platform, limit: 80 }),
    refetchInterval: 10_000,
  });
  return (
    <div className="space-y-5">
      {q.data?.platforms && q.data.platforms.length > 0 && (
        <section className="space-y-2" aria-label="Applied by source">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-base font-semibold">By source</h2>
            <Link href="/applications" className="text-xs font-medium text-primary underline">View all applications</Link>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
            {q.data.platforms.map((p) => (
              <Card key={p.platform} className={cn('space-y-1.5 p-3 transition-colors', platform === p.platform && 'ring-2 ring-primary')}>
                <div className="flex items-center justify-between gap-2">
                  <button type="button" onClick={() => setPlatform((cur) => (cur === p.platform ? 'all' : p.platform))} className="text-left font-medium hover:underline">
                    {platformLabel(p.platform)}
                  </button>
                  <Badge tone={p.submitted24h > 0 ? 'success' : 'neutral'}>{p.submitted24h} / 24h</Badge>
                </div>
                <p className="text-xs text-muted-foreground tabular-nums">
                  {p.submitted} sent · {p.needsInput} waiting · {p.failed} failed ({p.total} total)
                </p>
                <Link href={`/applications?platform=${encodeURIComponent(p.platform)}`} className="inline-flex items-center gap-1 text-xs text-primary underline">
                  Open list<ArrowRight className="size-3" aria-hidden />
                </Link>
              </Card>
            ))}
          </div>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div role="group" aria-label="Filter event source" className="flex flex-wrap gap-2">
          {SOURCE_TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => setSource(t.id)}
              aria-pressed={source === t.id}
              className={cn(
                'min-h-9 rounded-full border px-3 text-xs font-medium',
                source === t.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted',
              )}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Select aria-label="Filter platform" className="w-auto" value={platform} onChange={(e) => setPlatform(e.target.value)}>
            <option value="all">All sources</option>
            {(q.data?.platforms ?? []).map((p) => (
              <option key={p.platform} value={p.platform}>{platformLabel(p.platform)}</option>
            ))}
          </Select>
          <Button size="sm" variant="outline" loading={q.isFetching} onClick={() => void q.refetch()}>
            <RefreshCw className="size-3.5" aria-hidden />Refresh
          </Button>
        </div>
      </div>

      {q.isLoading ? (
        <Skeleton className="h-72" />
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : q.data && q.data.activity.length > 0 ? (
        <Card><ul className="divide-y divide-border">{q.data.activity.map((e) => <ActivityRow key={e.id} entry={e} />)}</ul></Card>
      ) : (
        <EmptyState icon={Activity} title="No events yet" description="Agent runs, LinkedIn and Instahyre submissions, and audit events appear here live." />
      )}
    </div>
  );
}

export default function AgentsPage() {
  const [tab, setTab] = useState<'overview' | 'activity'>('overview');
  const q = useQuery({ queryKey: keys.team, queryFn: api.team.list, refetchInterval: 20_000 });
  const lanes = useQuery({ queryKey: [...keys.team, 'lanes'], queryFn: api.team.lanes, refetchInterval: 20_000 });
  return (
    <>
      <PageHeader title="Agents" description="Each one does a single job for you. Switch one off to pause it, or inspect live progress and audit logs." />
      <div role="tablist" aria-label="Agents view" onKeyDown={onTabListKeyDown} className="mb-4 flex gap-2">
        {([
          { id: 'overview', label: 'Overview' },
          { id: 'activity', label: 'Activity & audit' },
        ] as const).map((t) => (
          <button
            key={t.id}
            role="tab"
            type="button"
            id={`agents-tab-${t.id}`}
            aria-selected={tab === t.id}
            tabIndex={tab === t.id ? 0 : -1}
            onClick={() => setTab(t.id)}
            className={cn(
              'min-h-10 rounded-full border px-4 text-sm font-medium',
              tab === t.id ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-muted',
            )}
          >
            {t.label}
          </button>
        ))}
      </div>
      {tab === 'activity' ? (
        <ActivityPanel />
      ) : (
        <>
          {q.isError ? (
            <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
          ) : q.data ? (
            <Card><ul className="divide-y divide-border">{q.data.map((a) => <Agent key={a.key} agent={a} />)}</ul></Card>
          ) : (
            <Skeleton className="h-96" />
          )}
          {lanes.data && (
            <section className="mt-6 space-y-3" aria-label="Execution lanes">
              <h2 className="text-lg font-semibold">Execution lanes</h2>
              <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
                {lanes.data.map((lane) => (
                  <Card key={lane.id} className="space-y-2 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="font-medium">{lane.name}</h3>
                      <span className={`rounded-full px-2 py-0.5 text-xs font-medium capitalize ${LANE_BADGE[lane.state]}`}>{lane.state}</span>
                    </div>
                    <p className="text-xs text-muted-foreground">{lane.agent} · {lane.mode.replace(/_/g, ' ')}</p>
                    <p className="text-sm text-muted-foreground">{lane.detail}</p>
                  </Card>
                ))}
              </div>
            </section>
          )}
        </>
      )}
    </>
  );
}
