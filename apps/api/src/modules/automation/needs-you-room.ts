import type { PrismaService } from '../prisma/prisma.service';
import { startOfLocalDay } from './autopilot-counters';

/** Autopilot hands the user at most this many forms a day to finish, and none while this many are still waiting. */
export const MAX_NEEDS_YOU_PER_DAY = 10;
export const MAX_NEEDS_YOU_WAITING = 20;

/**
 * Most forms have a question only the user may answer. Without a limit autopilot would fill the Inbox with them, so it
 * hands over the best matches first, stops here, and goes on looking for forms it can send by itself.
 */
export async function hasNeedsYouRoom(
  prisma: Pick<PrismaService, 'inboxItem'>,
  userId: string,
  settings: { dailyCap?: number; timezone?: string } | null | undefined,
  now: Date,
): Promise<boolean> {
  const mine = { userId, kind: 'login' as const, payload: { path: ['reason'], equals: 'user_only_questions' } };
  const [today, waiting] = await Promise.all([
    prisma.inboxItem.count({ where: { ...mine, createdAt: { gte: startOfLocalDay(now, settings?.timezone ?? 'UTC') } } }),
    prisma.inboxItem.count({ where: { ...mine, status: 'open' } }),
  ]);
  return today < Math.min(settings?.dailyCap ?? MAX_NEEDS_YOU_PER_DAY, MAX_NEEDS_YOU_PER_DAY) && waiting < MAX_NEEDS_YOU_WAITING;
}
