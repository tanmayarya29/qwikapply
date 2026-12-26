import { timeAgo } from './utils';

/** Shown above matches that were scored by comparing skills and titles, without AI. */
export const UNREVIEWED_NOTE =
  'Some of these scores come from comparing the skills and job titles on your resume with the posting. AI hasn’t reviewed them, so we never apply to them without asking you.';

export type WhereFilter = 'any' | 'home' | 'remote' | 'visa_likely' | 'visa_stated';

export interface EmptyJobs { title: string; description: string; action?: { label: string; href: string } }

/** What the Jobs page says when it is empty: the next thing that would bring jobs in. */
export function emptyJobsMessage({ minScore, posted = 'any', where = 'any', follows, roles }: { minScore: number; posted?: 'any' | 'day' | 'week'; where?: WhereFilter; follows: number; roles: number }): EmptyJobs {
  if (posted !== 'any') {
    return { title: posted === 'day' ? 'No new matches in the last 24 hours' : 'No new matches in the last 7 days', description: 'Choose a longer time to see earlier ones.' };
  }
  if (where === 'home') {
    return {
      title: 'No matches in your country yet',
      description: 'We look for new ones every few hours. Check that your profile has your country.',
      action: { label: 'Check your profile', href: '/settings' },
    };
  }
  if (where === 'remote') {
    return {
      title: 'No remote matches open to your country yet',
      description: 'We only list jobs that say they take people from your country or from anywhere. Check that your profile has your country.',
      action: { label: 'Check your profile', href: '/settings' },
    };
  }
  if (where !== 'any') {
    return {
      title: 'No matches abroad with a visa yet',
      description: 'Turn on “Jobs abroad, only with visa sponsorship” in your job preferences, and we’ll look beyond your chosen places.',
      action: { label: 'Open job preferences', href: '/settings' },
    };
  }
  if (minScore) return { title: 'No matches at that level', description: 'Try a lower match level.' };
  if (!roles && !follows) {
    return {
      title: 'Tell us what you’re looking for',
      description: 'Add the roles and places you want, and we’ll find open jobs that fit your resume.',
      action: { label: 'Set job preferences', href: '/settings' },
    };
  }
  return { title: 'No matches yet', description: 'We check for new jobs every few hours. Ones that fit you show up here.' };
}

/** One line under the Jobs title: what is new, and how current it is. */
export function freshnessLine(f: { lastCheckedAt: string | null; checking: boolean; newToday: number } | undefined): string {
  const base = 'Scored against your resume.';
  if (!f) return base;
  const fresh = f.newToday ? `${f.newToday} posted in the last 24 hours. ` : '';
  if (f.checking) return `${fresh}Checking company sites now.`;
  return f.lastCheckedAt ? `${fresh}Company sites checked ${timeAgo(f.lastCheckedAt)}.` : `${fresh}${base}`;
}
