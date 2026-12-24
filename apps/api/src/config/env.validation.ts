/**
 * Fail-fast environment validation, wired into ConfigModule.forRoot({ validate }).
 */
export function parseEncryptionKey(raw: string | undefined): Buffer | null {
  if (!raw) return null;
  const value = raw.trim();
  if (/^[0-9a-fA-F]{64}$/.test(value)) return Buffer.from(value, 'hex');
  if (/^[A-Za-z0-9+/_-]+={0,2}$/.test(value)) {
    const buf = Buffer.from(value, 'base64');
    if (buf.length === 32) return buf;
  }
  return null;
}

export function validate(config: Record<string, unknown>): Record<string, unknown> {
  const errors: string[] = [];

  const jwtSecret = config.JWT_SECRET;
  if (typeof jwtSecret !== 'string' || jwtSecret.length < 32) {
    errors.push('JWT_SECRET is required and must be at least 32 characters');
  }

  if (!parseEncryptionKey(config.ENCRYPTION_KEY as string | undefined)) {
    errors.push(
      'ENCRYPTION_KEY is required and must be 32 bytes encoded as hex (64 chars) or base64 (generate with: openssl rand -hex 32)',
    );
  }

  const role = config.ROLE;
  if (role !== undefined && role !== '' && !['api', 'worker', 'all'].includes(String(role).trim().toLowerCase())) {
    errors.push('ROLE must be one of: api, worker, all (default all)');
  }

  const sentryDsn = config.SENTRY_DSN;
  if (sentryDsn !== undefined && sentryDsn !== '' && !/^https?:\/\//.test(String(sentryDsn))) {
    errors.push('SENTRY_DSN must be an http(s) URL when set (it is optional)');
  }

  const vapidPub = config.VAPID_PUBLIC_KEY;
  const vapidPriv = config.VAPID_PRIVATE_KEY;
  if (!!vapidPub !== !!vapidPriv) {
    errors.push('VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY must be set together (web push is optional; generate with: npx web-push generate-vapid-keys)');
  }
  const vapidSubject = config.VAPID_SUBJECT;
  if (vapidPub && vapidSubject !== undefined && vapidSubject !== '' && !/^(mailto:|https:\/\/)/.test(String(vapidSubject))) {
    errors.push('VAPID_SUBJECT must be a mailto: or https:// URL when set');
  }

  if (errors.length > 0) {
    throw new Error(`Invalid environment configuration:\n - ${errors.join('\n - ')}`);
  }
  return config;
}
