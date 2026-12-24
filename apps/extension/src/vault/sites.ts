/** Which addresses the vault works on. Always the exact origin: scheme, host and port. */

/** Set by build.mjs. Until an outside security test has passed, the vault takes made-up logins on test pages only. */
declare const __QWIKAPPLY_REAL_LOGINS__: boolean;
export const REAL_LOGINS = typeof __QWIKAPPLY_REAL_LOGINS__ === 'boolean' && __QWIKAPPLY_REAL_LOGINS__;

const TEST_HOST = /^(localhost|127\.0\.0\.1|[a-z0-9-]+\.(localhost|test))$/;

/** The origin a login may be kept for and used on, or null. */
export function loginOrigin(url: string | undefined, real = REAL_LOGINS): string | null {
  try {
    const u = new URL(url ?? '');
    const test = TEST_HOST.test(u.hostname);
    if (u.username || u.password) return null;
    if (test) return u.protocol === 'http:' || u.protocol === 'https:' ? u.origin : null;
    return real && u.protocol === 'https:' ? u.origin : null;
  } catch {
    return null;
  }
}
