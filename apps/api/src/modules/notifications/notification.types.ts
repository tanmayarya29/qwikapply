export type NotificationKind = 'applied' | 'needs_input' | 'failed' | 'interview' | 'digest' | 'info';

export const NOTIFICATION_KINDS: NotificationKind[] = ['applied', 'needs_input', 'failed', 'interview', 'digest', 'info'];

export interface NotificationInput {
  kind: NotificationKind;
  title: string;
  body?: string;
  /** The application it is about. When its job is abroad, the message says so, and what is known about a visa. */
  applicationId?: string;
  link?: string;
  /** The employer's page, for a step the user finishes there. */
  page?: string;
  /** Channels that tell the user this in another way, so they don't hear it twice. */
  notVia?: string[];
  urgent?: boolean;
  /** Only the user can do this step (a CAPTCHA), so the daily summary doesn't hold it back. */
  handsNeeded?: boolean;
}

export interface NotificationTarget {
  id: string;
  email: string | null;
  telegramChatId: string | null;
}

export interface NotificationChannel {
  id: string;
  /** Whether the channel is configured at all (e.g. SMTP present). */
  isEnabled(): boolean;
  /** Whether this channel can reach this user (e.g. has a chat id). */
  canReach(user: NotificationTarget): boolean;
  send(user: NotificationTarget, n: NotificationInput): Promise<void>;
}

export const NOTIFICATION_CHANNELS = Symbol('NOTIFICATION_CHANNELS');

const HTML_ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = (s: string): string => s.replace(/[&<>"']/g, (c) => HTML_ESC[c]);

/** Escape Telegram legacy-Markdown control characters in untrusted text. */
export const escapeTelegramMarkdown = (s: string): string => s.replace(/([_*`[\]])/g, '\\$1');
