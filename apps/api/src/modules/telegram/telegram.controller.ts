import { Controller, Get, Post, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { TelegramStatusDto, TelegramUnlinkDto } from './dto/telegram-response.dto';
import { TelegramService } from './telegram.service';
import { PrismaService } from '../prisma/prisma.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';

@Controller('telegram')
export class TelegramController {
  constructor(
    private readonly telegram: TelegramService,
    private readonly prisma: PrismaService,
  ) {}

  /** `?poll=1` only reports status and never issues a new link token. */
  @Get('status')
  @ApiOkResponse({ type: TelegramStatusDto })
  async getStatus(@CurrentUser('sub') userId: string, @Query('poll') poll?: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { telegramChatId: true },
    });

    const linked = !!user?.telegramChatId;
    // Random single-use token (15 min TTL); only issued while not linked
    const linkToken = linked || poll ? null : await this.telegram.createLinkToken(userId);

    return {
      linked,
      chatId: user?.telegramChatId ?? null,
      linkToken,
      botUsername: this.telegram.getBotUsername(),
    };
  }

  @Post('unlink')
  @ApiOkResponse({ type: TelegramUnlinkDto })
  async unlink(@CurrentUser('sub') userId: string) {
    await this.telegram.unlinkUser(userId);
    return { success: true };
  }
}
