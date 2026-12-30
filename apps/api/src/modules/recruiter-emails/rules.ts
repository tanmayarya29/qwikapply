import type { ConfigService } from '@nestjs/config';

export const DAY = 86_400_000;
/** One conversation per person: a new email to the same address waits this long. */
export const RECONTACT_DAYS = 30;
/** Days after the previous email, for the first and second follow-up. */
export const FOLLOW_UP_DAYS = [5, 7];
/** How long we keep looking for a reply after the last email. */
export const LISTEN_DAYS = 14;
/** The application has moved on, so an email about it would be out of place. */
export const OVER_STATUSES = ['interviewing', 'offered', 'rejected', 'withdrawn'];

/** Personal mail services: a recruiter's private address, not a work one. */
const PERSONAL = /@(gmail|googlemail|yahoo|ymail|hotmail|outlook|live|msn|icloud|me|aol|proton|protonmail|rediffmail|gmx|zoho|mail)\.[a-z.]+$/i;
export const isPersonalAddress = (email: string) => PERSONAL.test(email);

const testAddresses = (config: ConfigService) =>
  (config.get<string>('OUTREACH_EMAIL_TEST_TO') ?? '')
    .toLowerCase()
    .split(',')
    .map((a) => a.trim())
    .filter(Boolean);

/**
 * Whether this user's emails may reach real people. Until the user has turned automatic emails on, only the test
 * addresses can receive anything. OUTREACH_EMAIL_LIVE decides for everyone when set: true opens it, false closes it.
 */
export function isLive(config: ConfigService, realSendingAt: Date | null | undefined): boolean {
  const all = config.get<string>('OUTREACH_EMAIL_LIVE');
  return all === 'true' || (all !== 'false' && !!realSendingAt);
}
export const isTestAddress = (config: ConfigService, email: string) => testAddresses(config).includes(email.toLowerCase());
export const mayReceive = (config: ConfigService, realSendingAt: Date | null | undefined, email: string) =>
  isLive(config, realSendingAt) || isTestAddress(config, email);

/** Rules on unasked-for emails are strict in these countries, so nothing goes there unless the user sends it. */
const STRICT_PLACE = /\b(germany|deutschland|berlin|munich|münchen|hamburg|frankfurt|cologne|köln|stuttgart|düsseldorf|united arab emirates|uae|dubai|abu dhabi|sharjah)\b/i;
/** place: the job's location, or the whole posting when it gives none. */
export const isStrictPlace = (place: string, email: string) => STRICT_PLACE.test(place) || /\.(de|ae)$/i.test(email);

/** Follow-ups go out in the user's working hours, Monday to Friday (unless OUTREACH_EMAIL_24X7=true). */
export function isWorkingTime(now: Date, timezone: string): boolean {
  if (process.env.OUTREACH_EMAIL_24X7 === 'true') return true;
  const read = (timeZone: string) => new Intl.DateTimeFormat('en-US', { weekday: 'short', hour: 'numeric', hourCycle: 'h23', timeZone }).formatToParts(now);
  let parts: Intl.DateTimeFormatPart[];
  try {
    parts = read(timezone);
  } catch {
    parts = read('UTC');
  }
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? '';
  const hour = Number(get('hour'));
  return !['Sat', 'Sun'].includes(get('weekday')) && hour >= 9 && hour < 17;
}
