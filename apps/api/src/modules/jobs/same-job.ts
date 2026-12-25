import type { Prisma } from '@prisma/client';
import { APPLIED_STATUSES, AppStatus } from '../applications/statuses';
import type { PrismaService } from '../prisma/prisma.service';
import { normalizeQuestion } from '../profile/answer-resolver';
import { CITY_ALIASES } from '../profile/derived-answers';

/** Recorded when the user applies although one of their rules advises against it, so later steps leave their choice alone. */
export const CHOSEN_ANYWAY = 'You chose to apply anyway';

export const choseAnyway = async (prisma: PrismaService, applicationId: string): Promise<boolean> =>
  (await prisma.applicationTimeline.count({ where: { applicationId, details: CHOSEN_ANYWAY } })) > 0;

/** Started or sent: a second application for the same job would reach the employer twice. */
export const STARTED_OR_SENT: Prisma.ApplicationWhereInput = {
  OR: [{ appliedAt: { not: null } }, { submitAttemptedAt: { not: null } }, { status: { in: [...APPLIED_STATUSES, AppStatus.QUEUED, AppStatus.APPLYING] } }],
};

const DAY_MS = 24 * 3600_000;

/** Applications that take a company's one place: sent within the user's number of days, running now, or clicked Submit and never confirmed. */
export const holdsCompany = (cooldownDays: number, now: Date): Prisma.ApplicationWhereInput => {
  const since = new Date(now.getTime() - cooldownDays * DAY_MS);
  return {
    OR: [
      { appliedAt: { gt: since } },
      { status: { in: [AppStatus.QUEUED, AppStatus.APPLYING] } },
      { submitAttemptedAt: { gt: since }, lastError: 'submit_unconfirmed' },
    ],
  };
};

/** Asked right before every run the app starts by itself, so no path can send a company a second application. */
export async function companyTaken(prisma: PrismaService, userId: string, applicationId: string, companyId: string, now = new Date()): Promise<boolean> {
  const settings = await prisma.autopilotSettings.findUnique({ where: { userId }, select: { companyCooldownDays: true } });
  const days = settings?.companyCooldownDays ?? 0;
  if (!(days > 0)) return false;
  return (await prisma.application.count({ where: { userId, id: { not: applicationId }, job: { companyId }, ...holdsCompany(days, now) } })) > 0;
}

export function knownCities(location?: string | null): string[] {
  const text = ` ${normalizeQuestion(location ?? '')} `;
  return [...new Set(CITY_ALIASES.filter((names) => names.some((n) => text.includes(` ${n} `))).map((names) => names[0]))].sort();
}

/** "Bangalore" and "Bengaluru, Karnataka, India" are one place. Text with no city we know is compared as written. */
export function placeKey(location?: string | null): string {
  return knownCities(location).join('|') || normalizeQuestion(location ?? '').trim();
}

const sameTitle = (a: string, b: string) => normalizeQuestion(a) === normalizeQuestion(b);

export interface ListedJob {
  companyId: string;
  title: string;
  location?: string | null;
}

/** One role that a company lists more than once, such as under a city's old and new name. */
export const isSameJob = (a: ListedJob, b: ListedJob): boolean =>
  a.companyId === b.companyId && sameTitle(a.title, b.title) && placeKey(a.location) === placeKey(b.location);

/** Another application of this user, started or sent, for the same role under a different listing. */
export async function sentForSameJob(prisma: PrismaService, userId: string, applicationId: string, job: ListedJob): Promise<boolean> {
  const others = await prisma.application.findMany({
    where: { userId, id: { not: applicationId }, job: { companyId: job.companyId }, ...STARTED_OR_SENT },
    select: { job: { select: { companyId: true, title: true, location: true } } },
  });
  return (others ?? []).some((o) => isSameJob(o.job, job));
}
