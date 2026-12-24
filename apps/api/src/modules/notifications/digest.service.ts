import { Injectable, Logger } from '@nestjs/common';
import { Cron, CronExpression } from '@nestjs/schedule';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { PrismaService } from '../prisma/prisma.service';
import { NotificationInput } from './notification.types';
import { NotificationsService } from './notifications.service';
import { localHour } from './quiet-hours';

export const DIGEST_HOUR = 18;

export function buildDigest(rows: { kind: string; title: string }[]): NotificationInput {
  const counts: Record<string, number> = {};
  for (const r of rows) counts[r.kind] = (counts[r.kind] || 0) + 1;
  const summary = Object.entries(counts).map(([k, v]) => `${v} ${k.replace('_', ' ')}`).join(', ');
  const titles = rows.slice(0, 10).map((r) => `- ${r.title}`).join('\n');
  const more = rows.length > 10 ? `\n...and ${rows.length - 10} more` : '';
  return {
    kind: 'digest',
    title: `Daily digest: ${rows.length} unread update${rows.length === 1 ? '' : 's'}`,
    body: `${summary}\n\n${titles}${more}`,
  };
}

@Injectable()
export class NotificationDigestService {
  private readonly logger = new Logger(NotificationDigestService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly notifications: NotificationsService,
  ) {}

  private async runLocked(name: string, ttlSeconds: number, fn: () => Promise<void>) {
    const got = await this.ephemeral.acquireLock(`cron:${name}`, ttlSeconds);
    if (!got) {
      this.logger.debug(`Cron "${name}" is held by another instance; skipping`);
      return;
    }
    try {
      await fn();
    } catch (err: any) {
      this.logger.error(`Cron "${name}" failed: ${err.message}`);
    }
    // Not released on purpose: TTL < interval stops a slower instance re-running this tick.
  }

  @Cron(CronExpression.EVERY_HOUR)
  async sendDailyDigests() {
    await this.runLocked('notification-digests', 50 * 60, async () => { await this.run(new Date()); });
  }

  async run(now: Date): Promise<number> {
    const settings = await this.prisma.notificationSettings.findMany({
      where: { digest: 'daily', OR: [{ email: true }, { telegram: true }, { push: true }] },
      include: { user: { select: { id: true, email: true, telegramChatId: true } } },
    });
    let sent = 0;
    for (const s of settings) {
      try {
        const tz = (await this.prisma.autopilotSettings.findUnique({ where: { userId: s.userId }, select: { timezone: true } }))?.timezone || 'UTC';
        if (localHour(now, tz) !== DIGEST_HOUR) continue;

        const key = `notif-digest:${s.userId}`;
        if (await this.ephemeral.get(key)) continue;

        const rows = await this.prisma.notification.findMany({
          where: { userId: s.userId, readAt: null, kind: { not: 'digest' }, createdAt: { gte: new Date(now.getTime() - 24 * 3600_000) } },
          orderBy: { createdAt: 'desc' },
          select: { kind: true, title: true },
        });
        if (!rows.length) continue;

        await this.ephemeral.set(key, now.toISOString(), 20 * 3600);
        await this.notifications.sendVia(s.user, buildDigest(rows), { email: s.email, telegram: s.telegram, push: s.push });
        sent++;
      } catch (err: any) {
        this.logger.error(`Digest failed for ${s.userId}: ${err.message}`);
      }
    }
    return sent;
  }
}
