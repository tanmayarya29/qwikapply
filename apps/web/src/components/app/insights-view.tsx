import { BarChart3 } from 'lucide-react';
import type { Insights } from '@/lib/api';
import { Card, EmptyState } from '@/components/ui/card';
import { platformLabel } from '@/lib/application-view';
import { bestBy, MIN_FOR_BEST, share } from '@/lib/stats';

const pct = (n: number) => `${Math.round(n * 100)}%`; // rate is a 0..1 ratio

function Funnel({ f }: { f: Insights['funnel'] }) {
  const of = (n: number, base: number, baseLabel: string) => {
    const p = share(n, base);
    return p == null ? undefined : `${p}% of ${baseLabel}`;
  };
  const rows: { label: string; value: number; note?: string }[] = [
    { label: 'Matched', value: f.matched },
    { label: 'Applied', value: f.applied, note: of(f.applied, f.matched, 'matched') },
    { label: 'Interviewing', value: f.interviewing, note: of(f.interviewing, f.applied, 'applied') },
    { label: 'Offer', value: f.offer, note: of(f.offer, f.applied, 'applied') },
    { label: 'Rejected', value: f.rejected, note: of(f.rejected, f.applied, 'applied') },
    { label: 'Needs you', value: f.needsYou },
  ];
  const max = Math.max(1, ...rows.map((r) => r.value));
  return (
    <ul className="space-y-2">
      {rows.map((r) => (
        <li key={r.label} className="grid grid-cols-[6.5rem_1fr_2.5rem] items-center gap-x-3 gap-y-0.5 text-sm">
          <span>{r.label}</span>
          <div className="h-3 rounded-full bg-muted" role="img" aria-label={`${r.label}: ${r.value}`}>
            <div className="h-3 rounded-full bg-primary" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
          <span className="text-right tabular-nums">{r.value}</span>
          {r.note && <span className="col-start-2 text-xs text-muted-foreground">{r.note}</span>}
        </li>
      ))}
    </ul>
  );
}

export function WeeklyChart({ weekly }: { weekly: Insights['weekly'] }) {
  const W = 480, H = 160, pad = 24;
  const max = Math.max(1, ...weekly.flatMap((w) => [w.applied, w.responses]));
  const slot = (W - pad) / Math.max(1, weekly.length);
  const bw = Math.max(4, Math.min(16, slot / 2 - 2));
  const y = (v: number) => H - pad - (v / max) * (H - pad - 8);
  const label = (d: string) => new Date(d).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
  return (
    <div>
      <svg viewBox={`0 0 ${W} ${H}`} className="w-full" role="img" aria-label={`Weekly applications and responses over the last ${weekly.length} weeks. A table follows with the same numbers.`}>
        <line x1={pad} x2={W} y1={H - pad} y2={H - pad} stroke="var(--border)" />
        {weekly.map((w, i) => {
          const x = pad + i * slot + slot / 2;
          return (
            <g key={w.weekStart}>
              <rect x={x - bw - 1} y={y(w.applied)} width={bw} height={H - pad - y(w.applied)} rx={2} fill="var(--primary)" />
              <rect x={x + 1} y={y(w.responses)} width={bw} height={H - pad - y(w.responses)} rx={2} fill="var(--success)" />
              {(weekly.length <= 8 || i % 2 === 0) && (
                <text x={x} y={H - 8} textAnchor="middle" fontSize="9" fill="var(--muted-foreground)">{label(w.weekStart)}</text>
              )}
            </g>
          );
        })}
      </svg>
      <div className="mt-1 flex gap-4 text-xs text-muted-foreground">
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-primary" aria-hidden />Applied</span>
        <span className="inline-flex items-center gap-1"><span className="size-2.5 rounded-sm bg-success" aria-hidden />Responses</span>
      </div>
      <details className="mt-2 text-sm">
        <summary className="cursor-pointer text-primary">View as table</summary>
        <table className="mt-2 w-full text-left">
          <caption className="sr-only">Applications and responses per week</caption>
          <thead><tr className="text-xs text-muted-foreground"><th scope="col" className="py-1">Week of</th><th scope="col">Applied</th><th scope="col">Responses</th></tr></thead>
          <tbody>
            {weekly.map((w) => (
              <tr key={w.weekStart} className="border-t border-border"><th scope="row" className="py-1 font-normal">{label(w.weekStart)}</th><td className="tabular-nums">{w.applied}</td><td className="tabular-nums">{w.responses}</td></tr>
            ))}
          </tbody>
        </table>
      </details>
    </div>
  );
}

function DataTable({ caption, first, rows }: { caption: string; first: string; rows: { key: string; name: string; applied: number; responses: number; rate?: number }[] }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">Nothing to show yet.</p>;
  const hasRate = rows.some((r) => r.rate !== undefined);
  return (
    <table className="w-full text-left text-sm">
      <caption className="sr-only">{caption}</caption>
      <thead>
        <tr className="text-xs text-muted-foreground">
          <th scope="col" className="py-1">{first}</th><th scope="col">Applied</th><th scope="col">Responses</th>{hasRate && <th scope="col">Rate</th>}
        </tr>
      </thead>
      <tbody>
        {rows.map((r) => (
          <tr key={r.key} className="border-t border-border">
            <th scope="row" className="max-w-40 truncate py-2 font-normal">{r.name}</th>
            <td className="tabular-nums">{r.applied}</td>
            <td className="tabular-nums">{r.responses}</td>
            {hasRate && <td className="tabular-nums">{r.rate !== undefined ? pct(r.rate) : ''}</td>}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Stat({ label, value, note, small }: { label: string; value: string; note?: string; small?: boolean }) {
  return (
    <Card className="p-4">
      <p className="text-sm text-muted-foreground">{label}</p>
      <p className={`mt-1 font-bold ${small ? 'truncate text-xl' : 'text-3xl tabular-nums'}`}>{value}</p>
      {note && <p className="mt-0.5 text-xs text-muted-foreground">{note}</p>}
    </Card>
  );
}

export function InsightsView({ data }: { data: Insights }) {
  const f = data.funnel;
  const bestPlatform = bestBy(data.byPlatform);
  const topResume = bestBy(data.byResume);
  const total = f.matched + f.applied + f.interviewing + f.offer + f.rejected + f.needsYou;
  if (total === 0 && data.weekly.every((w) => w.applied === 0)) {
    return <EmptyState icon={BarChart3} title="No applications yet" description="Once QwikApply starts applying for you, your results and what’s working will show up here." />;
  }
  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Stat label="Response rate" value={pct(data.responseRate)} note={`${data.byPlatform.reduce((n, r) => n + r.responses, 0)} replies to ${f.applied} applications`} />
        <Stat label="Median days to a response" small={data.medianDaysToResponse == null} value={data.medianDaysToResponse == null ? 'No replies yet' : String(data.medianDaysToResponse)} />
        <Stat label="Best platform" small value={bestPlatform ? platformLabel(bestPlatform.platform) : 'Not enough replies yet'} note={bestPlatform ? `${pct(bestPlatform.rate)} replied, from ${bestPlatform.applied} applications` : `Needs a platform with ${MIN_FOR_BEST} applications and a reply`} />
        <Stat label="Top resume" small value={topResume?.name ?? 'Not enough replies yet'} note={topResume ? `${pct(topResume.rate)} replied, from ${topResume.applied} applications` : `Needs a resume with ${MIN_FOR_BEST} applications and a reply`} />
      </div>
      <Card className="space-y-3 p-4"><h2 className="font-semibold">Funnel</h2><Funnel f={f} /></Card>
      <Card className="space-y-3 p-4"><h2 className="font-semibold">Last weeks</h2>
        {data.weekly.length ? <WeeklyChart weekly={data.weekly} /> : <p className="text-sm text-muted-foreground">Nothing to show yet.</p>}
      </Card>
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <Card className="space-y-3 p-4"><h2 className="font-semibold">By resume</h2>
          <DataTable caption="Results by resume" first="Resume" rows={data.byResume.map((r) => ({ key: r.resumeId, name: r.name, applied: r.applied, responses: r.responses, rate: r.rate }))} />
        </Card>
        <Card className="space-y-3 p-4"><h2 className="font-semibold">By platform</h2>
          <DataTable caption="Results by platform" first="Platform" rows={data.byPlatform.map((r) => ({ key: r.platform, name: platformLabel(r.platform), applied: r.applied, responses: r.responses, rate: r.rate }))} />
        </Card>
      </div>
      <Card className="space-y-3 p-4"><h2 className="font-semibold">Top companies</h2>
        <DataTable caption="Top companies" first="Company" rows={data.topCompanies.map((r) => ({ key: r.company, name: r.company, applied: r.applied, responses: r.responses }))} />
      </Card>
    </div>
  );
}
