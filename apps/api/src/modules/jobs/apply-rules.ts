import { IN_PROGRESS_STATUSES } from '../applications/statuses';
import type { PlacedJob } from '../personal-answers/abroad';
import type { PrismaService } from '../prisma/prisma.service';
import { onlySponsoredAbroad } from './only-sponsored';
import { STARTED_OR_SENT, isSameJob } from './same-job';

const DAY_MS = 24 * 3600_000;

export type ApplyConcern = 'same_job' | 'company' | 'visa' | 'country';

export interface Concern {
  reason: ApplyConcern;
  /** One plain sentence for the user. */
  message: string;
}

/**
 * The rules autopilot follows, for jobs the user picked themselves: one application per company, and jobs abroad only
 * with a visa sponsor. Returns the first rule each application breaks. The best matches of a batch go first, so the
 * others at the same company are the ones left out.
 */
export async function applyConcerns(
  prisma: PrismaService,
  userId: string,
  applicationIds: string[],
  noSponsor: (job: PlacedJob) => boolean = () => false,
  now = new Date(),
): Promise<Map<string, Concern>> {
  const out = new Map<string, Concern>();
  const rows = await prisma.application.findMany({ where: { userId, id: { in: applicationIds } }, include: { job: { include: { company: true } } } });
  if (!rows.length) return out;
  rows.sort((a, b) => (b.matchScore ?? -1) - (a.matchScore ?? -1));

  const [settings, others, allowed] = await Promise.all([
    prisma.autopilotSettings.findUnique({ where: { userId }, select: { companyCooldownDays: true } }),
    prisma.application.findMany({
      where: { userId, job: { companyId: { in: [...new Set(rows.map((r) => r.job.companyId))] } }, ...STARTED_OR_SENT },
      select: { id: true, status: true, appliedAt: true, job: { select: { companyId: true, title: true, location: true } } },
    }),
    onlySponsoredAbroad(prisma, userId),
  ]);
  const listed = allowed ? new Set((await prisma.application.findMany({ where: { userId, id: { in: applicationIds }, job: { is: allowed } }, select: { id: true } })).map((r) => r.id)) : null;
  const days = settings?.companyCooldownDays ?? 0;
  const since = now.getTime() - days * DAY_MS;
  const recent = (o: { appliedAt: Date | null; status: string }) => (o.appliedAt ? o.appliedAt.getTime() > since : IN_PROGRESS_STATUSES.includes(o.status));

  const chosen: { id: string; job: { companyId: string; title: string; location: string | null } }[] = [];
  for (const r of rows) {
    const company = r.job.company.name;
    const earlier = others.filter((o) => o.id !== r.id && o.job.companyId === r.job.companyId);
    const concern = ((): Concern | null => {
      if ([...earlier, ...chosen].some((o) => isSameJob(o.job, r.job))) {
        return { reason: 'same_job', message: `You already applied for this role at ${company}. It is listed more than once.` };
      }
      if ((listed && !listed.has(r.id)) || noSponsor(r.job)) {
        return { reason: 'visa', message: `This job is abroad, and nothing shows that ${company} sponsors a visa for it.` };
      }
      if (days > 0 && (earlier.some(recent) || chosen.some((o) => o.job.companyId === r.job.companyId))) {
        return { reason: 'company', message: `You already have an application at ${company} from the last ${days} days.` };
      }
      // Last, because one caller lets it pass and the rules above have to hold there too.
      if (listed && !r.job.countries.length) {
        return { reason: 'country', message: 'We don’t know which country this job is in yet, so we can’t check your visa rule.' };
      }
      return null;
    })();
    if (concern) out.set(r.id, concern);
    else chosen.push(r);
  }
  return out;
}
