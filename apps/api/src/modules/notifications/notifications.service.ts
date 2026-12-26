import { Inject, Injectable, Logger } from '@nestjs/common';
import { firstRead } from '../../common/first-read';
import { homeOf } from '../jobs/only-sponsored';
import { visaLine } from '../jobs/who-can-apply';
import { PrismaService } from '../prisma/prisma.service';
import { EventsGateway } from '../websockets/events.gateway';
import { NOTIFICATION_CHANNELS, NotificationChannel, NotificationInput } from './notification.types';
import { isQuietHour, localHour } from './quiet-hours';

@Injectable()
export class NotificationsService {
  private readonly logger = new Logger(NotificationsService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly events: EventsGateway,
    @Inject(NOTIFICATION_CHANNELS) private readonly channels: NotificationChannel[],
  ) {}

  async getSettings(userId: string) {
    return firstRead(() => this.prisma.notificationSettings.upsert({ where: { userId }, create: { userId }, update: {} }));
  }

  /** Records the notification, pushes it live, and fans out to external channels. Never throws. */
  async notify(userId: string, input: NotificationInput, now: Date = new Date()): Promise<void> {
    try {
      const abroad = input.applicationId ? await this.abroadLine(userId, input.applicationId) : null;
      const n = abroad ? { ...input, body: [input.body, abroad].filter(Boolean).join('\n') } : input;
      const row = await this.prisma.notification.create({
        data: { userId, kind: n.kind, title: n.title, body: n.body ?? null, link: n.link ?? null },
      });
      try {
        this.events.sendToUser(userId, 'notification:new', row);
      } catch (err: any) {
        this.logger.warn(`Realtime push failed for ${userId}: ${err.message}`);
      }
      await this.fanOut(userId, n, now);
    } catch (err: any) {
      this.logger.error(`notify failed for ${userId}: ${err.message}`);
    }
  }

  private async abroadLine(userId: string, applicationId: string): Promise<string | null> {
    try {
      const [app, home] = await Promise.all([
        this.prisma.application.findFirst({
          where: { id: applicationId, userId },
          select: { job: { select: { location: true, sponsorship: true, sponsorshipQuote: true, remote: true, countries: true, company: { select: { sponsorRecords: true } } } } },
        }),
        homeOf(this.prisma, userId),
      ]);
      return app && visaLine(app.job, home);
    } catch (err: any) {
      this.logger.warn(`No visa line for ${applicationId}: ${err.message}`); // the message itself matters more
      return null;
    }
  }

  private async fanOut(userId: string, n: NotificationInput, now: Date) {
    const [settings, user, autopilot] = await Promise.all([
      this.getSettings(userId),
      this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, email: true, telegramChatId: true } }),
      this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { timezone: true } }),
    ]);
    if (!user) return;
    // The feed row is the digest's source. A step waiting on the user's hands can't wait for the evening, so it goes to the chat.
    const daily = settings.digest === 'daily';
    if (daily && !n.handsNeeded) return;
    if (!n.urgent && isQuietHour(localHour(now, autopilot?.timezone || 'UTC'), settings.quietStart, settings.quietEnd)) return;

    const wanted: Record<string, boolean> = { email: settings.email && !daily, telegram: settings.telegram, push: settings.push };
    await this.sendVia(user, n, wanted);
  }

  /** Sends via each enabled+wanted+reachable channel; failures are isolated and logged. */
  async sendVia(
    user: { id: string; email: string | null; telegramChatId: string | null },
    n: NotificationInput,
    wanted: Record<string, boolean>,
  ) {
    await Promise.all(
      this.channels
        .filter((c) => wanted[c.id] && !n.notVia?.includes(c.id) && c.isEnabled() && c.canReach(user))
        .map(async (c) => {
          try {
            await c.send(user, n);
          } catch (err: any) {
            this.logger.error(`Channel ${c.id} failed for ${user.id}: ${err.message}`);
          }
        }),
    );
  }

  async list(userId: string, cursor?: string, limit = 20) {
    const take = Math.min(Math.max(limit || 20, 1), 100);
    const rows = await this.prisma.notification.findMany({
      where: { userId },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: take + 1,
      ...(cursor ? { cursor: { id: cursor }, skip: 1 } : {}),
    });
    const hasMore = rows.length > take;
    const items = hasMore ? rows.slice(0, take) : rows;
    return { items, nextCursor: hasMore ? items[items.length - 1].id : null };
  }

  async markRead(userId: string, ids?: string[], all?: boolean) {
    const where: any = { userId, readAt: null };
    if (!all) {
      if (!ids?.length) return { updated: 0 };
      where.id = { in: ids };
    }
    const res = await this.prisma.notification.updateMany({ where, data: { readAt: new Date() } });
    return { updated: res.count };
  }

  async unreadCount(userId: string) {
    return { count: await this.prisma.notification.count({ where: { userId, readAt: null } }) };
  }

  async updateSettings(userId: string, data: Record<string, unknown>) {
    return this.prisma.notificationSettings.upsert({ where: { userId }, create: { userId, ...data }, update: data });
  }
}
