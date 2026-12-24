import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { z } from 'zod';
import { apiBase, cookieOptions, TOKEN_COOKIE, tokenMaxAge } from '@/lib/server';

const body = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('login'), email: z.string().email(), password: z.string().min(1) }),
  z.object({
    mode: z.literal('register'),
    email: z.string().email(),
    password: z.string().min(8),
    name: z.string().min(1).max(200),
    referralCode: z.string().trim().max(64).optional(),
    acceptTerms: z.literal(true),
  }),
]);

/** Logs in / registers against the API and keeps the JWT in an httpOnly cookie. */
export async function POST(req: Request) {
  const parsed = body.safeParse(await req.json().catch(() => null));
  if (!parsed.success) {
    return NextResponse.json({ message: 'Please check your details and try again.' }, { status: 400 });
  }
  const { mode, ...creds } = parsed.data;
  if (creds && 'referralCode' in creds && !creds.referralCode) delete creds.referralCode;

  let res: Response;
  try {
    res = await fetch(`${apiBase()}/auth/${mode}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(creds),
      cache: 'no-store',
    });
  } catch {
    return NextResponse.json({ message: "We can't reach QwikApply right now. Please try again in a moment." }, { status: 502 });
  }

  const data = await res.json().catch(() => ({}));
  if (!res.ok || !data.accessToken) {
    const message =
      res.status === 401
        ? 'That email and password don’t match.'
        : res.status === 409
          ? 'An account with this email already exists. Try signing in.'
          : Array.isArray(data.message)
            ? data.message.join(' ')
            : data.message || 'Something went wrong. Please try again.';
    return NextResponse.json({ message }, { status: res.status === 200 ? 500 : res.status });
  }

  (await cookies()).set(TOKEN_COOKIE, data.accessToken, cookieOptions(tokenMaxAge(data.accessToken)));
  return NextResponse.json({ user: data.user });
}

export async function DELETE() {
  (await cookies()).set(TOKEN_COOKIE, '', { ...cookieOptions(0), maxAge: 0 });
  return NextResponse.json({ ok: true });
}
