import { assertPublicHttpUrl } from '../../common/security/url-guard';

export const ATS_USER_AGENT = 'QwikApplyBot/1.0 (+job-discovery)';

export class AtsHttpError extends Error {
  constructor(
    public readonly status: number,
    public readonly url: string,
  ) {
    super(`HTTP ${status} for ${url}`);
    this.name = 'AtsHttpError';
  }
}

export interface AtsFetchOptions {
  signal?: AbortSignal;
  /** Per-attempt timeout. Default 15s. */
  timeoutMs?: number;
  accept?: string;
  /** JSON body: switches the request to POST (used only for read-only list endpoints that require POST). */
  jsonBody?: unknown;
  /** Optional extra headers (e.g. official API keys / User-Agent overrides). */
  headers?: Record<string, string>;
}

/** Allow only simple path-segment tokens (board names / ids) to be spliced into URLs. */
export function assertSafeToken(token: string, what = 'token'): string {
  if (!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,127}$/.test(token)) {
    throw new Error(`Invalid ${what}`);
  }
  return token;
}

async function attempt(url: string, opts: AtsFetchOptions): Promise<Response> {
  const timeout = AbortSignal.timeout(opts.timeoutMs ?? 15_000);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  const hasBody = opts.jsonBody !== undefined;
  return fetch(url, {
    method: hasBody ? 'POST' : 'GET',
    redirect: 'follow',
    signal,
    headers: {
      'User-Agent': ATS_USER_AGENT,
      Accept: opts.accept ?? 'application/json, text/html;q=0.8, */*;q=0.5',
      ...(hasBody ? { 'Content-Type': 'application/json' } : {}),
      ...(opts.headers ?? {}),
    },
    ...(hasBody ? { body: JSON.stringify(opts.jsonBody) } : {}),
  });
}

/**
 * GET (POST when `jsonBody` is set) with SSRF guard, timeout, caller AbortSignal and a single retry on 5xx / network error.
 * Throws AtsHttpError on non-2xx.
 */
export async function atsFetchText(url: string, opts: AtsFetchOptions = {}): Promise<string> {
  await assertPublicHttpUrl(url);
  let res: Response | undefined;
  let lastErr: unknown;
  for (let i = 0; i < 2; i++) {
    if (opts.signal?.aborted) throw opts.signal.reason ?? new Error('aborted');
    try {
      res = await attempt(url, opts);
      if (res.status < 500) break;
      lastErr = new AtsHttpError(res.status, url);
    } catch (e) {
      if (opts.signal?.aborted) throw e;
      lastErr = e;
      res = undefined;
    }
    if (i === 0) await new Promise((r) => setTimeout(r, 250));
  }
  if (!res) throw lastErr;
  if (!res.ok) throw new AtsHttpError(res.status, url);
  return res.text();
}

export async function atsFetchJson<T = unknown>(url: string, opts: AtsFetchOptions = {}): Promise<T> {
  const text = await atsFetchText(url, { accept: 'application/json', ...opts });
  return JSON.parse(text) as T;
}
