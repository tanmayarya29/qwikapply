export class TelegramStatusDto {
  linked: boolean;
  chatId: string | null;
  /** Single-use token for the bot deep link (t.me/bot?start=token); null when linked or polling. */
  linkToken: string | null;
  /** The bot's username, or null when Telegram is not set up on this server. */
  botUsername: string | null;
  /** This user may enter the bot token for this server. */
  canSetUp: boolean;
  /** Another program is using the same bot, so it can't answer here. */
  usedElsewhere: boolean;
}

export class TelegramBotDto {
  botUsername: string;
}

export class TelegramUnlinkDto {
  success: boolean;
}
