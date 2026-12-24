import { Module } from '@nestjs/common';
import { PrismaModule } from '../prisma/prisma.module';
import { TelegramModule } from '../telegram/telegram.module';
import { WebsocketsModule } from '../websockets/websockets.module';
import { EmailChannel } from './channels/email.channel';
import { PushChannel } from './channels/push.channel';
import { TelegramChannel } from './channels/telegram.channel';
import { NotificationDigestService } from './digest.service';
import { NOTIFICATION_CHANNELS } from './notification.types';
import { NotificationsController } from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { PushService } from './push.service';

@Module({
  imports: [PrismaModule, TelegramModule, WebsocketsModule],
  controllers: [NotificationsController],
  providers: [
    EmailChannel,
    TelegramChannel,
    PushChannel,
    PushService,
    {
      provide: NOTIFICATION_CHANNELS,
      useFactory: (e: EmailChannel, t: TelegramChannel, p: PushChannel) => [e, t, p],
      inject: [EmailChannel, TelegramChannel, PushChannel],
    },
    NotificationsService,
    NotificationDigestService,
  ],
  exports: [NotificationsService],
})
export class NotificationsModule {}
