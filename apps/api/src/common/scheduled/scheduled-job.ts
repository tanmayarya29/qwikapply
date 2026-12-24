import type { Logger } from '@nestjs/common';
import type { PrismaService } from '../../modules/prisma/prisma.service';
import type { EphemeralStoreService } from '../ephemeral/ephemeral-store.service';

interface Deps {
  prisma: PrismaService;
  ephemeral: EphemeralStoreService;
  logger: Pick<Logger, 'debug' | 'warn' | 'error'>;
}

/**
 * Runs a scheduled job on one instance only and records when it ran and how it went. The lock is not released: its time
 * limit is shorter than the job's interval, so a slower instance cannot run the same tick again. Returns null when
 * another instance has the tick or the job failed.
 */
export async function runScheduled<T>(deps: Deps, name: string, ttlSeconds: number, fn: () => Promise<T>): Promise<T | null> {
  if (!(await deps.ephemeral.acquireLock(`cron:${name}`, ttlSeconds))) {
    deps.logger.debug(`Scheduled job "${name}" is held by another instance; skipping`);
    return null;
  }
  const startedAt = new Date();
  await record(deps, name, { startedAt, finishedAt: null, ok: null, error: null }, true);
  try {
    const result = await fn();
    await record(deps, name, { startedAt, finishedAt: new Date(), ok: true, error: null });
    return result;
  } catch (err: any) {
    deps.logger.error(`Scheduled job "${name}" failed: ${err?.message ?? err}`);
    await record(deps, name, { startedAt, finishedAt: new Date(), ok: false, error: String(err?.message ?? err).slice(0, 500) });
    return null;
  }
}

/** Keeping the record must never stop the job itself. */
async function record(
  { prisma, logger }: Deps,
  name: string,
  data: { startedAt: Date; finishedAt: Date | null; ok: boolean | null; error: string | null },
  starting = false,
) {
  try {
    await prisma.scheduledJob.upsert({
      where: { name },
      create: { name, ...data, runs: 1 },
      update: { ...data, ...(starting ? { runs: { increment: 1 } } : {}) },
    });
  } catch (err: any) {
    logger.warn(`Could not record scheduled job "${name}": ${err?.message ?? err}`);
  }
}
