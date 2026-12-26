import { noToolsOn } from '../ats/apply-sites';

/**
 * Where QwikApply may create an account for the user. A site goes here only after its terms were read and allow a tool
 * to fill its sign-up form for the person it belongs to; note the date and the address of the terms. A site that is not
 * here is not allowed. None has been cleared yet. Workday needs an entry for each employer, whose own terms apply.
 */
export const CREATE_HOSTS: Record<string, { termsUrl: string; readOn: string }> = {};

/**
 * Sites whose terms rule out tools like ours, so we do not sign in there either. Read 2026-12-24: LinkedIn,
 * my.greenhouse.io and Indeed ("any automated system ... to access" the site). Instahyre and Naukri come through
 * noToolsOn. Not legal advice.
 */
const NO_SIGN_IN = ['linkedin.com', 'my.greenhouse.io', 'indeed.com'];

/** Made-up pages on the developer's own computer. */
const TEST_HOST = /^(localhost|127\.0\.0\.1|[a-z0-9-]+\.(localhost|test))$/;

export interface SiteRule {
  host: string;
  test: boolean;
  signIn: boolean;
  create: boolean;
  /** Its terms rule out tools like ours. */
  banned: boolean;
}

/** null: not a web address a login can be used on. */
export function siteRule(url: string): SiteRule | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.toLowerCase();
  if (TEST_HOST.test(host)) return { host, test: true, signIn: true, create: true, banned: false };
  if (u.protocol !== 'https:') return null;
  const banned = noToolsOn(url) || NO_SIGN_IN.some((h) => host === h || host.endsWith(`.${h}`));
  return { host, test: false, signIn: !banned, create: !banned && Object.hasOwn(CREATE_HOSTS, host), banned };
}
