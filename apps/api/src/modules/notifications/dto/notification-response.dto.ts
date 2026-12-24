export const NOTIFICATION_KINDS = ['applied', 'needs_input', 'failed', 'interview', 'digest', 'info'] as const;

export class AppNotificationDto {
  id: string;
  kind: (typeof NOTIFICATION_KINDS)[number];
  title: string;
  body: string | null;
  link: string | null;
  readAt: Date | null;
  createdAt: Date;
}

export class NotificationPageDto {
  items: AppNotificationDto[];
  nextCursor: string | null;
}

export class UnreadCountDto {
  count: number;
}

export class MarkReadResultDto {
  updated: number;
}

export class NotificationSettingsDto {
  inApp: boolean;
  email: boolean;
  telegram: boolean;
  push: boolean;
  digest: 'instant' | 'daily';
  /** Hour (0-23, user timezone) when quiet hours start. */
  quietStart: number | null;
  quietEnd: number | null;
}

export class PushPublicKeyDto {
  publicKey: string | null;
}

export class PushSubscribedDto {
  ok: boolean;
}

export class PushUnsubscribedDto {
  removed: number;
}
