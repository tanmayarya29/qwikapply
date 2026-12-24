import { Injectable } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';

@Injectable()
export class PushService {
  constructor(private readonly prisma: PrismaService) {}

  publicKey(): { publicKey: string | null } {
    return { publicKey: process.env.VAPID_PUBLIC_KEY || null };
  }

  async subscribe(userId: string, dto: { endpoint: string; keys: { p256dh: string; auth: string } }, userAgent?: string) {
    // The endpoint is globally unique; re-subscribing from another account moves it to the current user.
    await this.prisma.pushSubscription.upsert({
      where: { endpoint: dto.endpoint },
      create: { userId, endpoint: dto.endpoint, p256dh: dto.keys.p256dh, auth: dto.keys.auth, userAgent: userAgent?.slice(0, 255) ?? null },
      update: { userId, p256dh: dto.keys.p256dh, auth: dto.keys.auth, userAgent: userAgent?.slice(0, 255) ?? null },
    });
    return { ok: true };
  }

  async unsubscribe(userId: string, endpoint: string) {
    const res = await this.prisma.pushSubscription.deleteMany({ where: { userId, endpoint } });
    return { removed: res.count };
  }
}
