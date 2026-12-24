import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomInt } from 'crypto';
import { PrismaService } from '../prisma/prisma.service';

/** No 0/O/1/I/L to keep codes readable. */
const ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';

export function randomCode(len = 8): string {
  let s = '';
  for (let i = 0; i < len; i++) s += ALPHABET[randomInt(ALPHABET.length)];
  return s;
}

@Injectable()
export class ReferralsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
  ) {}

  private async ensureCode(userId: string): Promise<string> {
    const me = await this.prisma.user.findUnique({ where: { id: userId }, select: { referralCode: true } });
    if (me?.referralCode) return me.referralCode;
    for (let attempt = 0; attempt < 8; attempt++) {
      const code = randomCode(8);
      try {
        await this.prisma.user.update({ where: { id: userId }, data: { referralCode: code } });
        return code;
      } catch (e: any) {
        if (e?.code === 'P2002') continue; // unique collision: retry
        throw e;
      }
    }
    throw new Error('Could not allocate a referral code');
  }

  async get(userId: string) {
    const code = await this.ensureCode(userId);
    const base = String(this.config.get('WEB_URL', 'http://localhost:3000')).split(',')[0].trim().replace(/\/$/, '');
    const [invited, joined] = await Promise.all([
      this.prisma.user.count({ where: { referredById: userId } }),
      this.prisma.user.count({ where: { referredById: userId, resumes: { some: {} } } }),
    ]);
    return { code, link: `${base}/register?ref=${code}`, invited, joined };
  }
}
