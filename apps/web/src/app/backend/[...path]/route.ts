import { cookies } from 'next/headers';
import { NextResponse } from 'next/server';
import { apiBase, TOKEN_COOKIE } from '@/lib/server';

export const dynamic = 'force-dynamic';

const PASS_REQUEST_HEADERS = ['content-type', 'accept', 'accept-language', 'content-length'];
const PASS_RESPONSE_HEADERS = ['content-type', 'content-disposition', 'cache-control', 'retry-after'];

async function handle(req: Request, ctx: { params: Promise<{ path: string[] }> }) {
  const { path } = await ctx.params;
  if (path.some((s) => s === '..' || s === '.' || s.includes('\\'))) {
    return NextResponse.json({ message: 'Bad request' }, { status: 400 });
  }
  const token = (await cookies()).get(TOKEN_COOKIE)?.value;
  const url = new URL(req.url);
  const target = `${apiBase()}/${path.map(encodeURIComponent).join('/')}${url.search}`;

  const headers = new Headers();
  for (const h of PASS_REQUEST_HEADERS) {
    const v = req.headers.get(h);
    if (v) headers.set(h, v);
  }
  if (token) headers.set('authorization', `Bearer ${token}`);

  const hasBody = !['GET', 'HEAD'].includes(req.method);
  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: req.method,
      headers,
      body: hasBody ? req.body : undefined,
      // required by Node's fetch when streaming a request body
      ...(hasBody ? { duplex: 'half' } : {}),
      redirect: 'manual',
      cache: 'no-store',
    } as RequestInit);
  } catch {
    return NextResponse.json({ message: "We can't reach QwikApply right now." }, { status: 502 });
  }

  const out = new Headers();
  for (const h of PASS_RESPONSE_HEADERS) {
    const v = upstream.headers.get(h);
    if (v) out.set(h, v);
  }
  return new NextResponse([204, 205, 304].includes(upstream.status) ? null : upstream.body, {
    status: upstream.status,
    headers: out,
  });
}

export { handle as GET, handle as POST, handle as PUT, handle as PATCH, handle as DELETE };
