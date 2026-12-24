import { Body, Controller, ForbiddenException, Get, HttpCode, Post, Query } from '@nestjs/common';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ConnectionCheckDto } from '../../common/dto/connection-check.dto';
import { TelegramBotDto, TelegramStatusDto, TelegramUnlinkDto } from './dto/telegram-response.dto';
import { SetTelegramBotDto } from './dto/telegram.dto';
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
    const linkToken = linked || poll || !this.telegram.isEnabled() ? null : await this.telegram.createLinkToken(userId);

    return {
      linked,
      chatId: user?.telegramChatId ?? null,
      linkToken,
      botUsername: this.telegram.getBotUsername(),
      canSetUp: await this.telegram.canSetUp(userId),
      usedElsewhere: this.telegram.isUsedElsewhere(),
    };
  }

  /** The owner of this install pastes the token that BotFather gave them. */
  @Post('bot')
  @ApiCreatedResponse({ type: TelegramBotDto })
  async setBot(@CurrentUser('sub') userId: string, @Body() dto: SetTelegramBotDto) {
    if (!(await this.telegram.canSetUp(userId))) throw new ForbiddenException('Only the owner of this server can set up its Telegram bot.');
    return this.telegram.setToken(dto.token);
  }

  /** Sends the user a short test message. */
  @Post('check')
  @HttpCode(200)
  @ApiOkResponse({ type: ConnectionCheckDto })
  check(@CurrentUser('sub') userId: string) {
    return this.telegram.check(userId);
  }

  @Post('unlink')
  @ApiOkResponse({ type: TelegramUnlinkDto })
  async unlink(@CurrentUser('sub') userId: string) {
    await this.telegram.unlinkUser(userId);
    return { success: true };
  }
}
