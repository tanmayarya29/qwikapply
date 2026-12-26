import { createHash, randomBytes } from 'crypto';

export const DEVICE_TOKEN_PREFIX = 'qwd_';
export const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');
export const newDeviceToken = () => DEVICE_TOKEN_PREFIX + randomBytes(32).toString('base64url');

/** Unambiguous alphabet (no 0/O/1/I/L). */
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
export function newLinkCode(len = 8): string {
  const bytes = randomBytes(len);
  let out = '';
  for (let i = 0; i < len; i++) out += CODE_ALPHABET[bytes[i] % CODE_ALPHABET.length];
  return out;
}

export const normalizeLinkCode = (c: string) => c.replace(/[\s-]/g, '').toUpperCase();
export const linkCodeKey = (code: string) => `ext:link:${normalizeLinkCode(code)}`;

/** Detects the job platform from a URL's host. */
export function detectPlatform(rawUrl: string): string {
  let host = '';
  try {
    host = new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return 'custom';
  }
  const is = (d: string) => host === d || host.endsWith(`.${d}`);
  if (is('linkedin.com')) return 'linkedin';
  if (is('myworkdayjobs.com') || is('workday.com') || is('myworkdaysite.com')) return 'workday';
  if (is('indeed.com') || host.startsWith('indeed.') || host.includes('.indeed.')) return 'indeed';
  if (is('instahyre.com')) return 'instahyre';
  if (is('naukri.com')) return 'naukri';
  if (is('foundit.in')) return 'foundit';
  if (is('greenhouse.io')) return 'greenhouse';
  if (is('lever.co')) return 'lever';
  if (is('ashbyhq.com')) return 'ashby';
  if (is('smartrecruiters.com')) return 'smartrecruiters';
  if (is('workable.com')) return 'workable';
  return 'custom';
}

/** Platforms whose apply flow needs the user's own login (parked as requires_extension). */
export const LOGIN_WALLED_PLATFORMS = ['linkedin', 'workday', 'indeed', 'instahyre', 'naukri', 'foundit'];
