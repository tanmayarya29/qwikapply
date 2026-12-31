/** A post about an open role that the user pasted in. Only that user ever sees it. */
export const POST_PLATFORM = 'linkedin_post';

/** A job from an alert email that the user applied to on the job site. Only that user ever sees it. */
export const ALERT_PLATFORM = 'job_alert';

/** The address others may see. Private copies carry a mark per user, and some point at the user's own email: '' then. */
export function publicJobUrl(job: { url: string; platform: string }): string {
  if (job.platform !== POST_PLATFORM && job.platform !== ALERT_PLATFORM) return job.url;
  return job.url.startsWith('https://mail.google.com/') ? '' : job.url.replace(/#.*$/, '');
}

/**
 * Job feeds whose jobs the user applies to on the feed's own page. Their terms require the apply link to go there, and
 * Himalayas bans automated use of its site, so neither the server nor autopilot may ever run on these.
 */
export const MANUAL_APPLY_SOURCES: Record<string, string> = {
  himalayas: 'Himalayas',
  jobicy: 'Jobicy',
  remoteok: 'Remote OK',
  platsbanken: 'Platsbanken',
  remotive: 'Remotive',
  weworkremotely: 'We Work Remotely',
  arbeitnow: 'Arbeitnow',
  recruitee: 'Recruitee',
  personio: 'Personio',
  usajobs: 'USAJOBS',
  adzuna: 'Adzuna',
  themuse: 'The Muse',
  [POST_PLATFORM]: 'a LinkedIn post',
  [ALERT_PLATFORM]: 'a job alert email',
};

export const MANUAL_APPLY_PLATFORMS = Object.keys(MANUAL_APPLY_SOURCES);
