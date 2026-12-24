import { Injectable } from '@nestjs/common';
import { TelegramService } from '../../telegram/telegram.service';
import { escapeTelegramMarkdown, NotificationChannel, NotificationInput, NotificationTarget } from '../notification.types';

@Injectable()
export class TelegramChannel implements NotificationChannel {
  readonly id = 'telegram';

  constructor(private readonly telegram: TelegramService) {}

  isEnabled(): boolean {
    return this.telegram.isEnabled();
  }

  canReach(user: NotificationTarget): boolean {
    return !!user.telegramChatId;
  }

  async send(user: NotificationTarget, n: NotificationInput): Promise<void> {
    if (!user.telegramChatId) return;
    const text = [`*${escapeTelegramMarkdown(n.title)}*`, n.body ? escapeTelegramMarkdown(n.body) : null, n.link ?? null]
      .filter(Boolean)
      .join('\n\n');
    await this.telegram.sendToChat(user.telegramChatId, text, { markdown: true });
  }
}
