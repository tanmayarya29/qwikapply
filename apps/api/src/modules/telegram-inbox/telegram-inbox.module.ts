import { Module } from '@nestjs/common';
import { InboxModule } from '../inbox/inbox.module';
import { PrismaModule } from '../prisma/prisma.module';
import { TelegramModule } from '../telegram/telegram.module';
import { TelegramCodesService } from './telegram-codes.service';
import { TelegramQuestionsService } from './telegram-questions.service';

@Module({
  imports: [PrismaModule, InboxModule, TelegramModule],
  providers: [TelegramCodesService, TelegramQuestionsService],
  exports: [TelegramCodesService],
})
export class TelegramInboxModule {}
