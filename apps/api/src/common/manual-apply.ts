/** A post about an open role that the user pasted in. Only that user ever sees it. */
export const POST_PLATFORM = 'linkedin_post';

/**
 * Job feeds whose jobs the user applies to on the feed's own page. Their terms require the apply link to go there, and
 * Himalayas bans automated use of its site, so neither the server nor autopilot may ever run on these.
 */
export const MANUAL_APPLY_SOURCES: Record<string, string> = { himalayas: 'Himalayas', jobicy: 'Jobicy', remoteok: 'Remote OK', platsbanken: 'Platsbanken', [POST_PLATFORM]: 'a LinkedIn post' };

export const MANUAL_APPLY_PLATFORMS = Object.keys(MANUAL_APPLY_SOURCES);
