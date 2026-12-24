import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';

export const RETENTION_BATCH_SIZE = 1000;
/** Safety valve so one tick cannot loop forever on a misbehaving table. */
const MAX_BATCHES_PER_TABLE = 500;
/** Object-key prefix of run screenshots: screenshots/<userId>/<applicationId>/<file>. */
export const SCREENSHOT_PREFIX = 'screenshots/';
/** Applications in these statuses can no longer produce new screenshots. */
export const TERMINAL_APPLICATION_STATUSES = [
  'submitted', 'applied', 'interviewing', 'offered', 'rejected', 'withdrawn', 'failed', 'skipped',
];
const RESOLVED_INBOX_STATUSES = ['answered', 'dismissed', 'expired'] as const;

const DAY_MS = 24 * 3600 * 1000;

export interface RetentionConfig {
  llmUsageDays: number;
  auditDays: number;
  notificationDays: number;
  inboxDays: number;
  screenshotDays: number;
}

export interface RetentionResult {
  llmUsage: number;
  auditLogs: number;
  notifications: number;
  inboxItems: number;
  screenshots: number;
}

@Injectable()
export class RetentionService {
  private readonly logger = new Logger(RetentionService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly audit: AuditService,
    private readonly config: ConfigService,
  ) {}

  retentionConfig(): RetentionConfig {
    const days = (key: string, fallback: number) => {
      const n = Number(this.config.get(key, fallback));
      return Number.isFinite(n) && n > 0 ? n : fallback;
    };
    return {
      llmUsageDays: days('RETENTION_LLM_USAGE_DAYS', 90),
      auditDays: days('RETENTION_AUDIT_DAYS', 365),
      notificationDays: days('RETENTION_NOTIFICATION_DAYS', 90),
      inboxDays: 90,
      screenshotDays: days('RETENTION_SCREENSHOT_DAYS', 180),
    };
  }

  /** Daily at 03:30. Redis-locked so only one worker instance runs it. Only registered where ScheduleModule is (worker|all). */
  @Cron('30 3 * * *')
  async runDaily(): Promise<RetentionResult | null> {
    const got = await this.ephemeral.acquireLock('cron:retention-daily', 23 * 3600);
    if (!got) {
      this.logger.debug('Cron "retention-daily" is held by another instance; skipping');
      return null;
    }
    try {
      return await this.run();
    } catch (err: any) {
      this.logger.error(`Retention run failed: ${err.message}`);
      return null;
    }
  }

  async run(now: Date = new Date()): Promise<RetentionResult> {
    const cfg = this.retentionConfig();
    const cutoff = (days: number) => new Date(now.getTime() - days * DAY_MS);

    const result: RetentionResult = {
      llmUsage: await this.deleteInBatches((where, take) => this.prisma.llmUsage.findMany({ where, take, select: { id: true } }),
        (ids) => this.prisma.llmUsage.deleteMany({ where: { id: { in: ids } } }),
        { createdAt: { lt: cutoff(cfg.llmUsageDays) } }),
      auditLogs: await this.deleteInBatches((where, take) => this.prisma.auditLog.findMany({ where, take, select: { id: true } }),
        (ids) => this.prisma.auditLog.deleteMany({ where: { id: { in: ids } } }),
        { createdAt: { lt: cutoff(cfg.auditDays) } }),
      notifications: await this.deleteInBatches((where, take) => this.prisma.notification.findMany({ where, take, select: { id: true } }),
        (ids) => this.prisma.notification.deleteMany({ where: { id: { in: ids } } }),
        { readAt: { not: null }, createdAt: { lt: cutoff(cfg.notificationDays) } }),
      inboxItems: await this.deleteInBatches((where, take) => this.prisma.inboxItem.findMany({ where, take, select: { id: true } }),
        (ids) => this.prisma.inboxItem.deleteMany({ where: { id: { in: ids } } }),
        { status: { in: [...RESOLVED_INBOX_STATUSES] }, updatedAt: { lt: cutoff(cfg.inboxDays) } }),
      screenshots: await this.purgeScreenshots(cutoff(cfg.screenshotDays)),
    };

    this.logger.log(`Retention run complete: ${JSON.stringify(result)}`);
    await this.audit.record({
      userId: null,
      actor: 'system',
      action: AuditAction.RetentionRun,
      meta: { ...result },
    });
    return result;
  }

  /** Repeatedly selects up to a batch of ids matching `where` and deletes them. Returns the total deleted. */
  private async deleteInBatches(
    find: (where: any, take: number) => Promise<{ id: string }[]>,
    del: (ids: string[]) => Promise<{ count: number }>,
    where: Record<string, unknown>,
  ): Promise<number> {
    let total = 0;
    for (let i = 0; i < MAX_BATCHES_PER_TABLE; i++) {
      const rows = await find(where, RETENTION_BATCH_SIZE);
      if (rows.length === 0) break;
      const res = await del(rows.map((r) => r.id));
      total += res.count;
      if (rows.length < RETENTION_BATCH_SIZE) break;
    }
    return total;
  }

  /**
   * Deletes screenshot objects older than the cutoff whose application is in a terminal state (or no
   * longer exists). Keys are screenshots/<userId>/<applicationId>/<file>; objects with an unexpected
   * shape are left alone.
   */
  async purgeScreenshots(cutoff: Date): Promise<number> {
    const objects = await this.storage.listObjects(SCREENSHOT_PREFIX);
    const old = objects.filter((o) => o.lastModified < cutoff);
    if (old.length === 0) return 0;

    const byApp = new Map<string, string[]>();
    for (const o of old) {
      const appId = o.name.split('/')[2];
      if (!appId || o.name.split('/').length < 4) continue;
      byApp.set(appId, [...(byApp.get(appId) ?? []), o.name]);
    }
    const appIds = [...byApp.keys()];
    const live = new Set<string>();
    for (let i = 0; i < appIds.length; i += RETENTION_BATCH_SIZE) {
      const rows = await this.prisma.application.findMany({
        where: { id: { in: appIds.slice(i, i + RETENTION_BATCH_SIZE) }, status: { notIn: TERMINAL_APPLICATION_STATUSES } },
        select: { id: true },
      });
      rows.forEach((r) => live.add(r.id));
    }
    const keys = [...byApp.entries()].filter(([id]) => !live.has(id)).flatMap(([, k]) => k);

    let deleted = 0;
    for (let i = 0; i < keys.length; i += RETENTION_BATCH_SIZE) {
      const batch = keys.slice(i, i + RETENTION_BATCH_SIZE);
      const failed = await this.storage.deleteObjects(batch);
      deleted += batch.length - failed;
    }
    return deleted;
  }
}
