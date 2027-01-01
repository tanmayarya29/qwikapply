import { Module } from '@nestjs/common';
import { ApplicationsModule } from '../applications/applications.module';
import { BrowserModule } from '../browser/browser.module';
import { InboxModule } from '../inbox/inbox.module';
import { PrismaModule } from '../prisma/prisma.module';
import { TelegramModule } from '../telegram/telegram.module';
import { TelegramCaptchaRoundService } from './telegram-captcha-round.service';
import { TelegramCaptchasService } from './telegram-captchas.service';
import { TelegramCodesService } from './telegram-codes.service';
import { TelegramPicturesService } from './telegram-pictures.service';
import { TelegramQuestionsService } from './telegram-questions.service';

@Module({
  imports: [ApplicationsModule, BrowserModule, PrismaModule, InboxModule, TelegramModule],
  providers: [TelegramCaptchaRoundService, TelegramCaptchasService, TelegramCodesService, TelegramPicturesService, TelegramQuestionsService],
  exports: [TelegramCodesService, TelegramPicturesService],
})
export class TelegramInboxModule {}
