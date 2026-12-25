import { AppStatus } from '../applications/statuses';
import { scoreByRules } from '../matching/rules-match';
import { rulesProfileOf } from '../matching/rules-profile';
import type { PrismaService } from '../prisma/prisma.service';

/** Makes a posting one of the user's jobs, with a score, unless it already is one. It sends nothing. */
export async function takePosting(prisma: PrismaService, userId: string, jobId: string, details: string, now: Date): Promise<{ applicationId: string }> {
  const where = { userId_jobId: { userId, jobId } };
  const before = await prisma.application.findUnique({ where, select: { id: true } });
  if (before) return { applicationId: before.id };
  const [profile, job] = await Promise.all([
    rulesProfileOf(prisma, userId, now),
    prisma.jobListing.findUniqueOrThrow({ where: { id: jobId }, select: { title: true, description: true } }),
  ]);
  const fit = profile && scoreByRules(job, profile);
  const app = await prisma.application.upsert({
    where,
    update: {},
    create: {
      userId, jobId, status: AppStatus.MATCHED, matchScore: fit?.score ?? null, matchReason: fit?.reason ?? null, matchSource: 'rules',
      timeline: { create: { status: 'MATCHED', details, automated: false } },
    },
    select: { id: true },
  });
  return { applicationId: app.id };
}
