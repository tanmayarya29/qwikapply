'use client';
import Link from 'next/link';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Mail, Network, Search, Send, Users } from 'lucide-react';
import { toast } from 'sonner';
import { api, type AgentStatus } from '@/lib/api';
import { errorMessage, keys } from '@/lib/queries';
import { timeAgo } from '@/lib/utils';
import { Card, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { Switch } from '@/components/ui/form';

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

export default function AgentsPage() {
  const q = useQuery({ queryKey: keys.team, queryFn: api.team.list, refetchInterval: 20_000 });
  return (
    <>
      <PageHeader title="Agents" description="Each one does a single job for you. Switch one off to pause it; the others keep going." />
      {q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : q.data ? (
        <Card><ul className="divide-y divide-border">{q.data.map((a) => <Agent key={a.key} agent={a} />)}</ul></Card>
      ) : (
        <Skeleton className="h-96" />
      )}
    </>
  );
}
