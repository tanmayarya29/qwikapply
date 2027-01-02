import type { FieldDescriptor } from './types';

/** Job sites besides LinkedIn that the extension can apply on in the user's own tab, for a user who turned that on. */
export type SiteId = 'instahyre' | 'naukri' | 'foundit';

export const SITE_IDS: readonly SiteId[] = ['instahyre', 'naukri', 'foundit'];

export const SITES: Record<SiteId, { name: string; hosts: string[]; origins: string[]; start: string; profile: string; script: string }> = {
  // Starts at what the user already applied to there, so no company gets a second application.
  instahyre: { name: 'Instahyre', hosts: ['www.instahyre.com'], origins: ['https://www.instahyre.com/*'], start: 'https://www.instahyre.com/candidate/opportunities/?matching=true&status=1', profile: 'https://www.instahyre.com/candidate/profile/', script: 'instahyre.js' },
  naukri: { name: 'Naukri', hosts: ['www.naukri.com'], origins: ['https://www.naukri.com/*'], start: 'https://www.naukri.com/mnjuser/recommendedjobs', profile: 'https://www.naukri.com/mnjuser/profile', script: 'naukri.js' },
  foundit: { name: 'Foundit', hosts: ['www.foundit.in'], origins: ['https://www.foundit.in/*'], start: 'https://www.foundit.in/seeker/dashboard', profile: 'https://www.foundit.in/seeker/profile', script: 'foundit.js' },
};

export function siteOf(href: string | undefined): SiteId | null {
  try {
    const u = new URL(href ?? '');
    if (u.protocol !== 'https:') return null;
    const host = u.hostname.toLowerCase();
    return SITE_IDS.find((id) => SITES[id].hosts.includes(host)) ?? null;
  } catch {
    return null;
  }
}

/** From GET /extension/site-apply. */
export interface SiteStatus {
  site: string;
  available: boolean;
  enabled: boolean;
  allowed: boolean;
  reason: string;
  nextAllowedAt: string | null;
  startedToday: number;
  dailyLimit: number;
  signedIn: boolean | null;
  checkedAt: string | null;
}
export interface SiteFacts {
  sites: SiteStatus[];
  profile: { skills: string[]; roles: string[]; years: number | null } | null;
  rules: { excludeKeywords: string[]; includeKeywords: string[]; maxYearsRequired: number | null; graduationYears: number[] };
  /** Begun earlier and not known to be sent. Missing from an older server. */
  unfinished?: SiteUnfinished[];
}
export interface SiteUnfinished {
  site: string;
  applicationId: string;
  url: string;
  title: string;
  company: string;
  /** Apply was pressed, so only the site can say whether it went out. */
  pressed: boolean;
}

export type SiteStop = 'captcha' | 'warning' | 'login_wall' | 'question_unanswered' | 'form_changed' | 'unconfirmed' | 'not_sent' | 'error';
export interface SiteResult {
  outcome: 'submitted' | 'stopped';
  reason?: SiteStop;
  questions?: FieldDescriptor[];
}

/** From a script on one of these sites to the background script, which knows the site from the tab's own address. */
export type SiteRequest =
  | { type: 'siteState'; signedIn: boolean }
  /** Is this the tab that works by itself? Answers with what it needs, or null. */
  | { type: 'siteTask' }
  /** The user's own profile, read from the page they are signed in to. */
  | { type: 'siteProfile'; text: string; skills: string[] }
  | { type: 'siteSeen'; key: string }
  | { type: 'siteJobUrl' }
  /** The addresses of the jobs in the list the page shows, in its order. */
  | { type: 'siteListed' }
  /** This tab goes to another page of the site and works on there. */
  | { type: 'siteGoing'; url: string }
  /** That page cannot say any more about an earlier application, so it is not opened for it again. */
  | { type: 'siteGiveUp'; url: string }
  | { type: 'siteStart'; url: string; title: string; company: string; location?: string }
  | { type: 'siteSubmit'; applicationId: string }
  | { type: 'siteResult'; applicationId: string; result: SiteResult }
  | { type: 'siteHold'; reason: 'captcha' | 'warning' }
  | { type: 'siteEnd'; end: 'done' | 'empty' | 'stopped' }
  /** From the popup. */
  | { type: 'siteFacts' }
  | { type: 'siteRunNow'; site: SiteId };

export const isSiteRequest = (m: { type?: unknown } | null | undefined): m is SiteRequest =>
  typeof m?.type === 'string' && /^site[A-Z]/.test(m.type);
