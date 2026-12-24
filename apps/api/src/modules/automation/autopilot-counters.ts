import type { PrismaService } from '../prisma/prisma.service';
import { localParts, localToInstant } from '../autopilot/autopilot-policy';
import type { PolicyCounters, PolicySettings } from '../autopilot/autopilot-policy';

/** Start (UTC instant) of the user's current local day. */
export function startOfLocalDay(now: Date, timezone: string): Date {
  const p = localParts(now, timezone);
  return localToInstant(p.year, p.month, p.day, 0, timezone);
}

/**
 * Applications already submitted today (user's local day) plus runs in flight, total and per platform.
 * The ONE counters helper: the autopilot scheduler and the retry cron both count against the same caps.
 */
export async function loadPolicyCounters(
  prisma: Pick<PrismaService, 'application'>,
  userId: string,
  timezone: string,
  now: Date,
): Promise<PolicyCounters> {
  const since = startOfLocalDay(now, timezone);
  const rows = await prisma.application.findMany({
    where: {
      userId,
      OR: [{ appliedAt: { gte: since } }, { status: { in: ['queued', 'applying'] } }],
    },
    select: { job: { select: { platform: true } } },
  });
  const byPlatform: Record<string, number> = {};
  for (const r of rows) byPlatform[r.job.platform] = (byPlatform[r.job.platform] ?? 0) + 1;
  return { appliedToday: rows.length, appliedTodayByPlatform: byPlatform };
}

/** True when one more apply on `platform` fits under the daily and per-platform caps. */
export function withinDailyCaps(
  settings: Pick<PolicySettings, 'dailyCap' | 'perPlatformDailyCap'>,
  platform: string,
  counters: PolicyCounters,
): boolean {
  if (counters.appliedToday >= settings.dailyCap) return false;
  const caps =
    settings.perPlatformDailyCap && typeof settings.perPlatformDailyCap === 'object'
      ? (settings.perPlatformDailyCap as Record<string, unknown>)
      : {};
  const cap = caps[platform];
  return !(typeof cap === 'number' && (counters.appliedTodayByPlatform[platform] ?? 0) >= cap);
}

/** Advances the counters locally after an enqueue so one batch cannot exceed a cap. */
export function bumpCounters(counters: PolicyCounters, platform: string): void {
  counters.appliedToday++;
  counters.appliedTodayByPlatform[platform] = (counters.appliedTodayByPlatform[platform] ?? 0) + 1;
}
