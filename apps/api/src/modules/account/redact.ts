/**
 * Safety net for the data export: even if a query's select list grows a secret column,
 * these keys are stripped from the output at any depth.
 */
const SECRET_KEYS = new Set([
  'password',
  'imapPassword',
  'accessToken',
  'refreshToken',
  'tokenHash',
  'credentialsEncrypted',
  'cookiesEncrypted',
  'encryptedKey',
  'fingerprintJson',
  'stripeCustomerId',
  'stripeSubscriptionId',
  'embedding',
]);

export function stripSecrets<T>(value: T): T {
  if (Array.isArray(value)) return value.map(stripSecrets) as unknown as T;
  if (value instanceof Date) return value;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SECRET_KEYS.has(k)) continue;
      out[k] = stripSecrets(v);
    }
    return out as T;
  }
  return value;
}
