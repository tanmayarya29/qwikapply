import { asJsonObject } from '../matching/matching.logic';
import { countryOf } from '../resumes/places';

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** "Senior Backend Engineer II (Contract)" -> "Senior Backend Engineer": the words another company would use. */
function roleName(title: string): string {
  return title
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .split(/\s+[-–—|@]\s+|,|\s+at\s+/i)[0]
    .trim()
    .replace(/\b(?:I{1,3}|IV|V|[1-5])$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/** The titles of the last jobs, newest first. Internships and training count only when there is nothing else. */
export function rolesFromResume(contentJson: unknown): string[] {
  const c = asJsonObject(contentJson);
  const jobs: any[] = Array.isArray(c?.experience) ? c.experience : [];
  const titles = jobs.map((j) => roleName(str(j?.role) || str(j?.title))).filter((t) => t.length >= 3 && t.length <= 60);
  const grown = titles.filter((t) => !/\bintern(ship)?\b|\btrainee\b|\bapprentice\b|\bvolunteer\b/i.test(t));
  const pick = grown.length ? grown : titles.map((t) => t.replace(/\s*\b(intern(ship)?|trainee)\b\s*/i, ' ').trim()).filter((t) => t.length >= 3);
  const seen = new Set<string>();
  return pick.filter((t) => !seen.has(t.toLowerCase()) && !!seen.add(t.toLowerCase())).slice(0, 3);
}

const CURRENCIES: Record<string, string> = {
  india: 'INR', singapore: 'SGD', 'united arab emirates': 'AED', 'saudi arabia': 'SAR', qatar: 'QAR', kuwait: 'KWD', bahrain: 'BHD', oman: 'OMR',
  'united kingdom': 'GBP', germany: 'EUR', france: 'EUR', netherlands: 'EUR', ireland: 'EUR', spain: 'EUR', italy: 'EUR', portugal: 'EUR',
  'united states': 'USD', canada: 'CAD', australia: 'AUD', switzerland: 'CHF', poland: 'PLN', sweden: 'SEK',
};

export function currencyFor(country: string | null | undefined): string | null {
  const known = countryOf(country ?? '') ?? country ?? '';
  return CURRENCIES[known.toLowerCase()] ?? null;
}

export function isTimeZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}
