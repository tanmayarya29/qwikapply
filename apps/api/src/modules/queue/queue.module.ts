import { Module } from '@nestjs/common';
import { BullModule } from '@nestjs/bullmq';
import { BullBoardModule } from '@bull-board/nestjs';
import { ExpressAdapter } from '@bull-board/express';
import { BullMQAdapter } from '@bull-board/api/bullMQAdapter';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { NextFunction, Request, Response } from 'express';
import { isAdminRequest } from '../../common/admin-token';
import { PrismaService } from '../prisma/prisma.service';
import { QUEUE_NAMES } from './queue.constants';

export { QUEUE_NAMES } from './queue.constants';

/** Bull Board guard: `Authorization: Bearer <jwt>` of someone who is an admin right now. */
export const queueBoardGuard = (jwt: JwtService, prisma: PrismaService) => async (req: Request, res: Response, next: NextFunction) => {
  if (await isAdminRequest(req.headers.authorization, jwt, prisma)) return next();
  res.status(403).json({ statusCode: 403, message: 'Forbidden' });
};

@Module({
  imports: [
    BullModule.registerQueue(
      ...Object.values(QUEUE_NAMES).map(name => ({ name }))
    ),
    BullBoardModule.forRootAsync({
      inject: [ConfigService, PrismaService],
      useFactory: (config: ConfigService, prisma: PrismaService) => ({
        route: '/admin/queues',
        adapter: ExpressAdapter,
        middleware: queueBoardGuard(new JwtService({ secret: config.getOrThrow<string>('JWT_SECRET') }), prisma),
      }),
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
