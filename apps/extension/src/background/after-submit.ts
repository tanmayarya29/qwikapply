/**
 * Many sites answer with a new page, which ends the script on the form. This remembers which application each tab is
 * filling and looks at the next page of that tab for the site's confirmation.
 */
import type { PageOutcome } from '../shared/types';

export interface Pending {
  applicationId: string;
  /** Submit was pressed by QwikApply, so silence means "unconfirmed" rather than "still filling". */
  pressed: boolean;
  at: number;
}

export const PENDING_MS = 60 * 60_000;

/** What to do when the tab has loaded another page. */
export function afterLoad(p: Pending | undefined, page: { sent: boolean } | null, now = Date.now()): { report: PageOutcome | null; forget: boolean } {
  if (!p) return { report: null, forget: false };
  if (now - p.at > PENDING_MS) return { report: p.pressed ? 'unconfirmed' : null, forget: true };
  if (page?.sent) return { report: 'submitted', forget: true };
  if (p.pressed) return { report: 'unconfirmed', forget: true };
  // The user is still working through the form's pages. A page we cannot read is another site: stop looking.
  return { report: null, forget: page === null };
}
