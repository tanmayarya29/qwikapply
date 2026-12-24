import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { BullBoardModule } from '@bull-board/nestjs';
import { ExpressAdapter } from '@bull-board/express';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { JwtService } from '@nestjs/jwt';
import type { NextFunction, Request, Response } from 'express';
import { QUEUE_NAMES } from './queue.constants';

export { QUEUE_NAMES } from './queue.constants';

/**
 * Bull Board guard: requires `Authorization: Bearer <jwt>` whose role claim is admin.
 * The secret is read lazily because this runs per request, after ConfigModule has loaded .env.
 * Note: the role comes from the token claim (up to JWT_EXPIRES_IN stale).
 */
function bullBoardAdminOnly(req: Request, res: Response, next: NextFunction) {
  const header = req.headers.authorization;
  const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
  const secret = process.env.JWT_SECRET;
  if (!token || !secret) {
    res.status(401).json({ statusCode: 401, message: 'Unauthorized' });
    return;
  }
  try {
    const payload = new JwtService({ secret }).verify<{ role?: string }>(token);
    if (payload.role !== 'admin') {
      res.status(403).json({ statusCode: 403, message: 'Forbidden' });
      return;
    }
    next();
  } catch {
    res.status(401).json({ statusCode: 401, message: 'Unauthorized' });
  }
}

@Module({
  imports: [
    BullModule.registerQueue(
      ...Object.values(QUEUE_NAMES).map(name => ({ name }))
    ),
    BullBoardModule.forRoot({
      route: '/admin/queues',
      adapter: ExpressAdapter,
      middleware: bullBoardAdminOnly,
    }),
    ...Object.values(QUEUE_NAMES).map(name => 
      BullBoardModule.forFeature({
        name,
        adapter: BullMQAdapter,
      })
    ),
  ],
  exports: [BullModule],
})
export class QueueModule {}
