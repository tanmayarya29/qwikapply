import { Injectable, Logger } from '@nestjs/common';
import * as webpush from 'web-push';
import { PrismaService } from '../../prisma/prisma.service';
import { NotificationChannel, NotificationInput, NotificationTarget } from '../notification.types';

export const pushConfigured = (env: NodeJS.ProcessEnv = process.env): boolean =>
  !!(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);

/** Web Push (browser notifications). Disabled unless VAPID keys are configured. */
@Injectable()
export class PushChannel implements NotificationChannel {
  readonly id = 'push';
  private readonly logger = new Logger(PushChannel.name);
  private configured = false;

  constructor(private readonly prisma: PrismaService) {}

  isEnabled(): boolean {
    return pushConfigured();
  }

  /** Subscriptions are looked up at send time; a user with none is simply a no-op. */
  canReach(user: NotificationTarget): boolean {
    return !!user.id;
  }

  private ensureConfigured() {
    if (this.configured) return;
    webpush.setVapidDetails(
      process.env.VAPID_SUBJECT || 'mailto:admin@localhost',
      process.env.VAPID_PUBLIC_KEY!,
      process.env.VAPID_PRIVATE_KEY!,
    );
    this.configured = true;
  }

  static payload(n: NotificationInput): string {
    return JSON.stringify({
      title: n.title.slice(0, 120),
      body: (n.body ?? '').slice(0, 240),
      url: n.link && n.link.startsWith('/') ? n.link : '/',
      kind: n.kind,
      tag: n.kind,
    });
  }

  async send(user: NotificationTarget, n: NotificationInput): Promise<void> {
    const subs = await this.prisma.pushSubscription.findMany({ where: { userId: user.id } });
    if (subs.length === 0) return;
    this.ensureConfigured();
    const payload = PushChannel.payload(n);
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 3600, urgency: n.urgent ? 'high' : 'normal' });
        } catch (err: any) {
          if (err?.statusCode === 404 || err?.statusCode === 410) {
            await this.prisma.pushSubscription.deleteMany({ where: { id: s.id } });
            this.logger.log(`Removed expired push subscription ${s.id}`);
          } else {
            this.logger.warn(`Push to ${s.id} failed: ${err?.statusCode ?? ''} ${err?.message}`);
          }
        }
      }),
    );
  }
}
