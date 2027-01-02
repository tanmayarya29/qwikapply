/** Pure analytics over a user's applications. Tolerant of status vocabulary drift. */
import { isUnconfirmed } from '../applications/statuses';

export interface InsightApp {
  status: string;
  appliedAt: Date | null;
  submitAttemptedAt: Date | null;
  lastError: string | null;
  updatedAt: Date;
  resumeId: string | null;
  resumeName?: string | null;
  platform?: string | null;
  company?: string | null;
  timeline: { status: string; createdAt: Date }[];
}

const norm = (s: string) => (s || '').trim().toLowerCase();

const APPLIED = new Set(['submitted', 'applied', 'screening', 'interview', 'interviewing', 'offer', 'offered', 'rejected']);
const INTERVIEWING = new Set(['screening', 'interview', 'interviewing']);
const OFFER = new Set(['offer', 'offered']);
const REJECTED = new Set(['rejected']);
const RESPONSE = new Set([...INTERVIEWING, ...OFFER, ...REJECTED]);

export const isApplied = (s: string) => APPLIED.has(norm(s));
export const isResponse = (s: string) => RESPONSE.has(norm(s));

const DAY = 86_400_000;

/** Monday 00:00 UTC of the week containing d. */
export function weekStartUtc(d: Date): Date {
  const t = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate());
  const dow = (new Date(t).getUTCDay() + 6) % 7; // Mon=0
  return new Date(t - dow * DAY);
}

/** When the employer first responded: first response-status timeline row after appliedAt, else updatedAt. */
export function responseDate(app: InsightApp): Date | null {
  if (!isResponse(app.status)) return null;
  const after = app.appliedAt?.getTime() ?? -Infinity;
  const rows = app.timeline
    .filter((t) => isResponse(t.status) && t.createdAt.getTime() >= after)
    .sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  return rows[0]?.createdAt ?? app.updatedAt;
}

const rate = (responses: number, applied: number) => (applied > 0 ? Math.round((responses / applied) * 1000) / 1000 : 0);

export function median(xs: number[]): number | null {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

export function computeInsights(apps: InsightApp[], now: Date = new Date()) {
  const funnel = { matched: apps.length, applied: 0, interviewing: 0, offer: 0, rejected: 0, needsYou: 0 };
  const resumes = new Map<string, { resumeId: string; name: string; applied: number; responses: number }>();
  const platforms = new Map<string, { platform: string; applied: number; responses: number }>();
  const companies = new Map<string, { company: string; applied: number; responses: number }>();
  const days: number[] = [];

  const thisWeek = weekStartUtc(now);
  const weekly = Array.from({ length: 12 }, (_, i) => ({
    weekStart: new Date(thisWeek.getTime() - (11 - i) * 7 * DAY).toISOString().slice(0, 10),
    applied: 0,
    responses: 0,
  }));
  const weekIdx = new Map(weekly.map((w, i) => [w.weekStart, i]));
  const bump = (d: Date, key: 'applied' | 'responses') => {
    const i = weekIdx.get(weekStartUtc(d).toISOString().slice(0, 10));
    if (i !== undefined) weekly[i][key]++;
  };

  let appliedTotal = 0;
  let responseTotal = 0;
  for (const app of apps) {
    const st = norm(app.status);
    if (st === 'needs_input' && !isUnconfirmed({ ...app, status: st })) funnel.needsYou++;
    if (!APPLIED.has(st)) continue;
    appliedTotal++;
    funnel.applied++;
    if (INTERVIEWING.has(st)) funnel.interviewing++;
    if (OFFER.has(st)) funnel.offer++;
    if (REJECTED.has(st)) funnel.rejected++;
    const responded = RESPONSE.has(st);
    if (responded) responseTotal++;

    const plat = app.platform || 'Direct';
    const p = platforms.get(plat) ?? { platform: plat, applied: 0, responses: 0 };
    p.applied++;
    if (responded) p.responses++;
    platforms.set(plat, p);

    if (app.resumeId) {
      const r = resumes.get(app.resumeId) ?? { resumeId: app.resumeId, name: app.resumeName || 'Resume', applied: 0, responses: 0 };
      r.applied++;
      if (responded) r.responses++;
      resumes.set(app.resumeId, r);
    }

    const cname = app.company || 'Unknown';
    const c = companies.get(cname) ?? { company: cname, applied: 0, responses: 0 };
    c.applied++;
    if (responded) c.responses++;
    companies.set(cname, c);

    if (app.appliedAt) bump(app.appliedAt, 'applied');
    if (responded) {
      const rd = responseDate(app);
      if (rd) {
        bump(rd, 'responses');
        if (app.appliedAt) {
          const d = (rd.getTime() - app.appliedAt.getTime()) / DAY;
          if (d >= 0 && d < 365) days.push(d);
        }
      }
    }
  }

  const med = median(days);
  return {
    funnel,
    responseRate: rate(responseTotal, appliedTotal),
    medianDaysToResponse: med === null ? null : Math.round(med * 10) / 10,
    byResume: [...resumes.values()].map((r) => ({ ...r, rate: rate(r.responses, r.applied) })).sort((a, b) => b.applied - a.applied),
    byPlatform: [...platforms.values()].map((p) => ({ ...p, rate: rate(p.responses, p.applied) })).sort((a, b) => b.applied - a.applied),
    weekly,
    topCompanies: [...companies.values()].sort((a, b) => b.applied - a.applied || b.responses - a.responses).slice(0, 5),
  };
}
