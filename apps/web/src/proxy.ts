import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { TOKEN_COOKIE } from '@/lib/server';

const PUBLIC_PATHS = ['/login', '/register', '/forgot-password'];
/** Readable by everyone, signed in or not. */
const OPEN_PATHS = ['/terms', '/privacy', '/reset-password'];

/** Signed-out visitors go to /login; signed-in visitors skip the auth pages. */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const signedIn = Boolean(req.cookies.get(TOKEN_COOKIE)?.value);
  const isPublic = PUBLIC_PATHS.includes(pathname);

  if (OPEN_PATHS.includes(pathname)) return NextResponse.next();
  if (!signedIn && !isPublic) {
    const url = new URL('/login', req.url);
    if (pathname !== '/') url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }
  if (signedIn && isPublic) return NextResponse.redirect(new URL('/', req.url));
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|backend|_next|favicon.ico|.*\\..*).*)'],
};
