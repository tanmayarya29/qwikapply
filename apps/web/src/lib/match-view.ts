/** Shown above matches that were scored by comparing skills and titles, without AI. */
export const UNREVIEWED_NOTE =
  'Some of these scores come from comparing the skills and job titles on your resume with the posting. AI hasn’t reviewed them, so we never apply to them without asking you.';

export interface EmptyJobs { title: string; description: string; action?: { label: string; href: string } }

/** What the Jobs page says when it is empty: the next thing that would bring jobs in. */
export function emptyJobsMessage({ minScore, follows, roles }: { minScore: number; follows: number; roles: number }): EmptyJobs {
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
