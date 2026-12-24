import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { apiOrigin, TOKEN_COOKIE } from '@/lib/server';

/**
 * The browser's live connection (socket.io) cannot go through the HTTP proxy, so this hands the
 * page what it needs to open it: the API origin and the session token, held in memory only.
 * Same-origin and no-store; never written to localStorage.
 */
export async function GET() {
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  if (!token) return NextResponse.json({ message: 'Not signed in' }, { status: 401 });
  const publicOrigin = process.env.NEXT_PUBLIC_REALTIME_URL || apiOrigin();
  return NextResponse.json({ url: publicOrigin, token }, { headers: { 'cache-control': 'no-store' } });
}
