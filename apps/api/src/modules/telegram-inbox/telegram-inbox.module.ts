import { Module } from '@nestjs/common';
import { ApplicationsModule } from '../applications/applications.module';
import { InboxModule } from '../inbox/inbox.module';
import { PrismaModule } from '../prisma/prisma.module';
import { TelegramModule } from '../telegram/telegram.module';
import { TelegramCaptchasService } from './telegram-captchas.service';
import { TelegramCodesService } from './telegram-codes.service';
import { TelegramQuestionsService } from './telegram-questions.service';

@Module({
  imports: [ApplicationsModule, PrismaModule, InboxModule, TelegramModule],
  providers: [TelegramCaptchasService, TelegramCodesService, TelegramQuestionsService],
  exports: [TelegramCodesService],
})
export class TelegramInboxModule {}
