'use client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { BarChart3 } from 'lucide-react';
import { api, type AdminOverview } from '@/lib/api';
import { errorMessage } from '@/lib/queries';
import { Badge, Card, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui/card';
import { SwitchRow } from '@/components/ui/form';
import { fmtNum, fmtUsd, Stat, TableWrap, td, th } from './common';

const SERIES = [
  { key: 'submitted', label: 'Submitted', color: 'var(--success)' },
  { key: 'needsInput', label: 'Needs input', color: 'var(--warning)' },
  { key: 'failed', label: 'Failed', color: 'var(--danger)' },
] as const;

export function ApplicationsChart({ days }: { days: AdminOverview['applications']['last7d'] }) {
  const W = 480, H = 170, pad = 24;
  const totals = days.map((d) => d.submitted + d.failed + d.needsInput);
  const max = Math.max(1, ...totals);
  const slot = (W - pad) / Math.max(1, days.length);
  const bw = Math.min(28, slot - 8);
  const scale = (H - pad - 10) / max;
  const label = (d: string) => new Date(d).toLocaleDateString(undefined, { weekday: 'short' });
  const summary = days.map((d) => `${d.date}: ${d.submitted} submitted, ${d.needsInput} needs input, ${d.failed} failed`).join('. ');
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Applications per day for the last 7 days. ${summary}`}>
        <line x1={pad} x2={W} y1={H - pad} y2={H - pad} stroke="var(--border)" />
        {days.map((d, i) => {
          const x = pad + i * slot + (slot - bw) / 2;
          let y = H - pad;
          return (
            <g key={d.date}>
              {SERIES.map((s) => {
                const h = d[s.key] * scale;
                y -= h;
                return h > 0 ? <rect key={s.key} x={x} y={y} width={bw} height={h} fill={s.color} /> : null;
              })}
              <text x={x + bw / 2} y={H - 8} textAnchor="middle" fontSize="10" fill="var(--muted-foreground)">
                {label(d.date)}
              </text>
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex flex-wrap gap-4 text-xs text-muted-foreground">
        {SERIES.map((s) => (
          <span key={s.key} className="inline-flex items-center gap-1">
            <span className="size-2.5 rounded-sm" style={{ background: s.color }} aria-hidden />
            {s.label}
          </span>
        ))}
      </div>
    </div>
  );
}

export function OverviewBody({ data }: { data: AdminOverview }) {
  const { users, applications, queues, llm } = data;
  const anyApps = applications.last7d.some((d) => d.submitted + d.failed + d.needsInput > 0);
  return (
    <div className="space-y-8">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <Stat label="Users" value={fmtNum(users.total)} hint={Object.entries(users.byPlan).map(([p, n]) => `${n} ${p}`).join(', ') || undefined} />
        <Stat label="Active in 7 days" value={fmtNum(users.activeLast7d)} />
        <Stat label="Applications today" value={fmtNum(applications.today)} />
        <Stat label="AI cost, last 24h" value={fmtUsd(llm.last24h.estCostUsd)} hint={`${fmtNum(llm.last24h.calls)} calls, ${fmtNum(llm.last24h.errors)} errors`} />
      </div>

      <section aria-labelledby="apps-h">
        <h2 id="apps-h" className="mb-2 text-lg font-semibold">Applications, last 7 days</h2>
        <div className="rounded-xl border border-border bg-card p-4">
          {anyApps ? <ApplicationsChart days={applications.last7d} /> : <p className="py-6 text-center text-sm text-muted-foreground">No applications in the last 7 days.</p>}
        </div>
      </section>

      <section aria-labelledby="q-h">
        <h2 id="q-h" className="mb-2 text-lg font-semibold">Work queues</h2>
        {queues.length === 0 ? (
          <EmptyState icon={BarChart3} title="No queues reported" />
        ) : (
          <TableWrap>
            <table className="w-full" aria-label="Work queues">
              <thead className="border-b border-border">
                <tr>
                  <th className={th}>Queue</th>
                  <th className={th}>Waiting</th>
                  <th className={th}>Running</th>
                  <th className={th}>Scheduled</th>
                  <th className={th}>Failed</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {queues.map((q) => (
                  <tr key={q.name}>
                    <td className={td}>{q.name}</td>
                    <td className={`${td} tabular-nums`}>{q.waiting}</td>
                    <td className={`${td} tabular-nums`}>{q.active}</td>
                    <td className={`${td} tabular-nums`}>{q.delayed}</td>
                    <td className={`${td} tabular-nums`}>{q.failed > 0 ? <Badge tone="danger">{q.failed}</Badge> : 0}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
      </section>

      <section aria-labelledby="m-h">
        <h2 id="m-h" className="mb-2 text-lg font-semibold">AI cost by model, last 24h</h2>
        {llm.byModel.length === 0 ? (
          <EmptyState icon={BarChart3} title="No AI calls in the last 24 hours" />
        ) : (
          <TableWrap>
            <table className="w-full" aria-label="AI cost by model">
              <thead className="border-b border-border">
                <tr>
                  <th className={th}>Model</th>
                  <th className={th}>Calls</th>
                  <th className={th}>Tokens in</th>
                  <th className={th}>Tokens out</th>
                  <th className={th}>Est. cost</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {llm.byModel.map((m) => (
                  <tr key={`${m.provider}:${m.model}`}>
                    <td className={td}>
                      {m.provider} / {m.model}
                    </td>
                    <td className={`${td} tabular-nums`}>{fmtNum(m.calls)}</td>
                    <td className={`${td} tabular-nums`}>{fmtNum(m.inputTokens)}</td>
                    <td className={`${td} tabular-nums`}>{fmtNum(m.outputTokens)}</td>
                    <td className={`${td} tabular-nums`}>
                      {m.priced ? fmtUsd(m.estCostUsd) : <Badge tone="warning">No price set</Badge>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </TableWrap>
        )}
        {llm.byModel.some((m) => !m.priced) && (
          <p className="mt-2 text-xs text-muted-foreground">Models without a price are not included in the cost totals, so the real cost is higher.</p>
        )}
      </section>
    </div>
  );
}

function EasyApplySwitchCard() {
  const qc = useQueryClient();
  const key = ['admin', 'easy-apply'];
  const q = useQuery({ queryKey: key, queryFn: api.admin.easyApply });
  const set = useMutation({
    mutationFn: api.admin.setEasyApply,
    onSuccess: (d) => {
      qc.setQueryData(key, d);
      toast.success(d.enabled ? 'Easy Apply is available again.' : 'Easy Apply is stopped for everyone.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!q.data) return null;
  return (
    <Card className="mb-8 px-4 py-2">
      <SwitchRow title="LinkedIn Easy Apply for everyone" description="Switch this off to stop it at once for every user, whatever their own setting." checked={q.data.enabled} disabled={set.isPending} onCheckedChange={(on) => set.mutate(on)} />
    </Card>
  );
}

function SiteAccountsSwitchCard() {
  const qc = useQueryClient();
  const key = ['admin', 'site-accounts'];
  const q = useQuery({ queryKey: key, queryFn: api.admin.siteAccounts });
  const set = useMutation({
    mutationFn: api.admin.setSiteAccounts,
    onSuccess: (d) => {
      qc.setQueryData(key, d);
      toast.success('Saved. It counts from the next step on.');
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  if (!q.data) return null;
  return (
    <Card className="mb-8 px-4 py-2">
      <SwitchRow title="Job site sign-ins and new accounts for everyone" description="Switch this off to stop the extension signing in or creating accounts, for every user." checked={q.data.enabled} disabled={set.isPending} onCheckedChange={(enabled) => set.mutate({ enabled })} />
    </Card>
  );
}

export function AdminOverviewView() {
  const q = useQuery({ queryKey: ['admin', 'overview'], queryFn: api.admin.overview, refetchInterval: 30_000 });
  return (
    <>
      <PageHeader title="Admin" description="How the service is doing right now." />
      <EasyApplySwitchCard />
      <SiteAccountsSwitchCard />
      {q.isPending ? (
        <div className="space-y-4" aria-busy="true">
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[0, 1, 2, 3].map((i) => <Skeleton key={i} className="h-24" />)}
          </div>
          <Skeleton className="h-48" />
          <Skeleton className="h-32" />
        </div>
      ) : q.isError ? (
        <ErrorState message={errorMessage(q.error)} onRetry={() => q.refetch()} />
      ) : (
        <OverviewBody data={q.data} />
      )}
    </>
  );
}
