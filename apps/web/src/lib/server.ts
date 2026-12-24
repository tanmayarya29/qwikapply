export const TOKEN_COOKIE = 'qa_token';

export function apiOrigin(): string {
  return (process.env.API_URL || 'http://localhost:3001').replace(/\/+$/, '');
}

export function apiBase(): string {
  return `${apiOrigin()}/api/v1`;
}

/** Seconds until the JWT expires (from its `exp` claim), falling back to 7 days. */
export function tokenMaxAge(token: string): number {
  try {
    const payload = JSON.parse(Buffer.from(token.split('.')[1], 'base64url').toString('utf8'));
    if (typeof payload.exp === 'number') {
      return Math.max(60, payload.exp - Math.floor(Date.now() / 1000));
    }
  } catch {
    /* fall through */
  }
  return 60 * 60 * 24 * 7;
}

export function cookieOptions(maxAge: number) {
  return {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  };
}
