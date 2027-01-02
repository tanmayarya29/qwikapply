import { NextResponse } from 'next/server';
import type { NextRequest } from 'next/server';
import { TOKEN_COOKIE } from '@/lib/server';
import { PUBLIC_PAGES } from '@/lib/site';

const PUBLIC_PATHS = ['/login', '/register', '/forgot-password'];
/** Readable by everyone, signed in or not. */
const OPEN_PATHS = [...PUBLIC_PAGES.filter((p) => p !== '/'), '/reset-password'];

/** Marks the front page's own rewrite. Where the server's address and the visitor's differ (localhost and 127.0.0.1), the rewrite comes back in as a new request. */
const FRONT_PAGE = 'x-front-page';

/** Signed-out visitors see the front page at /, and go to /login from anywhere else; signed-in visitors skip the auth pages. */
export function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  const signedIn = Boolean(req.cookies.get(TOKEN_COOKIE)?.value);
  const isPublic = PUBLIC_PATHS.includes(pathname);

  // One address per page: the front page lives at /.
  if (pathname === '/welcome') return req.headers.has(FRONT_PAGE) ? NextResponse.next() : NextResponse.redirect(new URL('/', req.url));
  if (OPEN_PATHS.includes(pathname)) return NextResponse.next();
  if (!signedIn && pathname === '/') {
    const headers = new Headers(req.headers);
    headers.set(FRONT_PAGE, '1');
    return NextResponse.rewrite(new URL('/welcome', req.url), { request: { headers } });
  }
  if (!signedIn && !isPublic) {
    const url = new URL('/login', req.url);
    url.searchParams.set('next', pathname);
    return NextResponse.redirect(url);
  }
  if (signedIn && isPublic) return NextResponse.redirect(new URL('/', req.url));
  return NextResponse.next();
}

export const config = {
  matcher: ['/((?!api|backend|_next|favicon.ico|.*\\..*).*)'],
};
