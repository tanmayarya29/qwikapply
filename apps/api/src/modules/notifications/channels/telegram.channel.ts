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
    const text = [`*${escapeTelegramMarkdown(n.title)}*`, n.body ? escapeTelegramMarkdown(n.body) : null].filter(Boolean).join('\n\n');
    const buttons = [
      ...(n.page && isPublic(n.page) ? [[{ text: 'Open the form', url: n.page }]] : []),
      ...(n.link && isPublic(webUrl() + n.link) ? [[{ text: 'Open QwikApply', url: webUrl() + n.link }]] : []),
    ];
    await this.telegram.sendToChat(user.telegramChatId, text, { markdown: true, ...(buttons.length ? { buttons } : {}) });
  }
}

const webUrl = () => (process.env.WEB_URL ?? '').split(',')[0].trim().replace(/\/$/, '');

/** Telegram refuses a button that opens a page only this computer can reach, and "/inbox" alone looks like a command. */
function isPublic(url: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' && u.hostname.includes('.');
  } catch {
    return false;
  }
}
