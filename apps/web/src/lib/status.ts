/**
 * Maps API application statuses to the plain stages users see.
 * Internal states (FSM states, selectors, queues) never leave this layer.
 */
import type { Application, TimelineEntry } from './api';
import { maybeSent } from './application-view';

export type Stage = 'ready' | 'unconfirmed' | 'queued' | 'in_progress' | 'needs_you' | 'applied' | 'interviewing' | 'offer' | 'closed' | 'failed';

export const STAGES: { id: Stage; label: string; hint: string }[] = [
  { id: 'needs_you', label: 'Needs you', hint: 'Waiting for something only you can do' },
  { id: 'ready', label: 'Ready to apply', hint: 'Matches that have not been started' },
  { id: 'queued', label: 'Queued', hint: 'Lined up to apply' },
  { id: 'in_progress', label: 'In progress', hint: 'Being filled out now' },
  { id: 'unconfirmed', label: 'Sent, not confirmed', hint: 'Submit was pressed, but the site did not say that it arrived' },
  { id: 'applied', label: 'Applied', hint: 'Sent to the company' },
  { id: 'interviewing', label: 'Interviewing', hint: 'In conversation' },
  { id: 'offer', label: 'Offer', hint: 'You got an offer' },
  { id: 'closed', label: 'Closed', hint: 'Rejected, withdrawn or skipped' },
  { id: 'failed', label: "Couldn't apply", hint: 'We could not finish these' },
];

export function stageOf(status: string): Stage {
  const s = (status || '').toLowerCase();
  if (s === 'matched') return 'ready';
  if (s === 'queued') return 'queued';
  if (s === 'applying') return 'in_progress';
  if (s === 'needs_input') return 'needs_you';
  if (s === 'submitted' || s === 'applied' || s === 'screening') return 'applied';
  if (s.startsWith('interview')) return 'interviewing';
  if (s === 'offer' || s === 'offered') return 'offer';
  if (s === 'rejected' || s === 'withdrawn' || s === 'skipped') return 'closed';
  if (s === 'failed') return 'failed';
  return 'queued';
}

/** What decides an application's stage: its status, and whether Submit was already pressed. */
export type StageFields = { status: string; lastError?: string | null; submitAttemptedAt?: string | null };
export const stageOfApp = (app: StageFields): Stage => (maybeSent(app) ? 'unconfirmed' : stageOf(app.status));

export interface NeedsYou { text: string; action: string; /** In the app, or null for the job's own page. */ href: string | null }

const NEEDS: Record<string, { text: string; kind?: string; action?: string }> = {
  question_unanswered: { text: 'A question only you can answer', kind: 'question', action: 'Answer' },
  awaiting_approval: { text: 'Ready to send once you approve it', kind: 'approval', action: 'Review' },
  captcha: { text: 'The site asks for a human check', kind: 'captcha' },
  requires_extension: { text: 'You send this one in your own browser', kind: 'login' },
  submit_rejected: { text: 'The site turned the form down. Check it there and send it yourself' },
  fill_failed: { text: 'We could not fill in this form' },
  timeout: { text: 'The site took too long to answer' },
};

/** Why an application waits for the user and where to settle it. Null when it doesn't. */
export function needsYou(app: StageFields & { openInboxItems?: number }): NeedsYou | null {
  if (stageOfApp(app) !== 'needs_you') return null;
  const n = NEEDS[app.lastError ?? ''] ?? { text: 'Waiting for you' };
  return app.openInboxItems
    ? { text: n.text, action: n.action ?? 'Open in Inbox', href: n.kind ? `/inbox?kind=${n.kind}` : '/inbox' }
    : { text: n.text, action: 'Open job page', href: null };
}

/** Colour tone for each stage. Always shown with a dot AND a label, so meaning never rides on colour alone. */
export type Tone = 'neutral' | 'brand' | 'success' | 'warning' | 'danger' | 'info' | 'violet' | 'teal';

export const STAGE_TONE: Record<Stage, Tone> = {
  ready: 'brand',
  queued: 'neutral',
  unconfirmed: 'info',
  in_progress: 'info',
  needs_you: 'warning',
  applied: 'success',
  interviewing: 'violet',
  offer: 'teal',
  closed: 'neutral',
  failed: 'danger',
};

export const stageTone = (stage: Stage): Tone => STAGE_TONE[stage];

export const stageLabel = (stage: Stage) => STAGES.find((s) => s.id === stage)!.label;

/** Short status shown on a card, with a bit more precision than the stage. */
export function statusLabel(app: StageFields): string {
  switch ((app.status || '').toLowerCase()) {
    case 'rejected':
      return 'Not selected';
    case 'withdrawn':
      return 'Withdrawn';
    case 'skipped':
      return 'Skipped';
    case 'screening':
      return 'Under review';
    default:
      return stageLabel(stageOfApp(app));
  }
}

/** Turns an internal failure message into something a person can act on. Never leaks technical detail. */
export function plainFailureReason(raw: string | null | undefined): string {
  const t = (raw || '').toLowerCase();
  if (isNotEligible(t)) return skipReason(t) ?? '';
  if (!t) return 'We ran into a problem and could not finish this application.';
  if (/captcha|robot|verify you are human/.test(t)) return 'The site asked us to prove we are human. Open it yourself to finish.';
  if (/login|sign.?in|password|account/.test(t)) return 'The site needs you to sign in first.';
  if (/closed|no longer|not found|404|expired|removed|unavailable/.test(t)) return 'This job looks like it is no longer open.';
  if (/rate|too many|429|busy/.test(t)) return 'The site (or our AI helper) was busy. We will try again later.';
  if (/timeout|timed out|network|econn|unreachable/.test(t)) return 'The company site was too slow to respond.';
  if (/required|missing|invalid|validation/.test(t)) return 'The form needed information we did not have.';
  if (/submit|confirm/.test(t)) return 'We could not confirm that the application went through.';
  return 'We could not finish this application. You can open the job page to apply yourself.';
}

/** True when a skip note says the job didn't fit the user's experience or graduation settings. */
export const isNotEligible = (raw: string | null | undefined) => /not[_ ]eligible/i.test(raw ?? '');

/**
 * Plain reason a job was skipped for eligibility, e.g. "Skipped: asks for 3+ years of experience".
 * Returns null when the note is not an eligibility skip. Never shows the raw note.
 */
export function skipReason(raw: string | null | undefined): string | null {
  if (!isNotEligible(raw)) return null;
  const t = raw ?? '';
  const years = /(\d{1,2})\s*\+?\s*(?:years?|yrs?)/i.exec(t.replace(/not[_ ]eligible/i, ''));
  if (years) return `Skipped: asks for ${years[1]}+ years of experience`;
  if (/class of|batch|graduat|year/i.test(t.replace(/not[_ ]eligible/i, ''))) return 'Skipped: meant for a different graduation year';
  if (/level|senior|intern/i.test(t.replace(/not[_ ]eligible/i, ''))) return 'Skipped: not at your experience level';
  return 'Skipped: doesn’t fit your experience or graduation settings';
}

const SKIPPED_FOR_TERMS: Record<string, string> = {
  too_old: 'Cleared from your matches: the post is older than your “Posted within” setting. It comes back if you widen that.',
  terms_binding: 'Skipped: the form asks you to accept terms that would bind you beyond the application. You can still apply on the job page.',
  terms_untrue: 'Skipped: the form asks you to state that you wrote the application yourself, without help. You can still apply on the job page.',
  terms_declined: 'Skipped: you didn’t agree to this employer’s terms.',
};

/**
 * The skip reason for an application. The error field only says "not_eligible"; the specific reason ("asks for 3+
 * years…") is in the newest SKIPPED timeline note, so the two are read together.
 */
export function applicationSkipReason(app: Pick<Application, 'status' | 'lastError' | 'timeline'>): string | null {
  if ((app.status || '').toLowerCase() !== 'skipped') return null;
  const terms = SKIPPED_FOR_TERMS[app.lastError ?? ''];
  if (terms) return terms;
  const notes = (app.timeline ?? []).filter((e) => (e.status || '').toUpperCase() === 'SKIPPED' || isNotEligible(e.details)).map((e) => e.details ?? '');
  const specific = notes.find((d) => /^skipped:/i.test(d)) ?? notes.find((d) => isNotEligible(d)) ?? '';
  // Only an eligibility skip: the marker is in the error field (what the API sets) or in the note itself.
  if (!isNotEligible(app.lastError) && !isNotEligible(specific)) return null;
  return skipReason(`not_eligible ${app.lastError ?? ''} ${specific}`);
}

const TIMELINE_COPY: Record<string, string> = {
  MATCHED: 'Found as a match for you',
  QUEUED: 'Lined up to apply',
  STARTING: 'Starting the application',
  WAITING: 'Waiting for the page',
  TAILORING: 'Tailoring your resume',
  FILLING: 'Filling out the form',
  RETRYING: 'Retrying the application',
  ERROR: 'Ran into an error',
  NAVIGATING: 'Opened the application page',
  FORM_FILLING: 'Filling out the form',
  RESUME_TAILORED: 'Tailored your resume for this role',
  TAILORED: 'Tailored your resume for this role',
  SCREENSHOT: 'Saved a screenshot of where it stopped',
  SUBMITTING: 'Sending your application',
  SUBMITTED: 'Application sent',
  APPLIED: 'Application sent',
  CAPTCHA: 'The site asked for a human check. Sent to your Inbox',
  PAUSED: 'The site needs you to sign in. Sent to your Inbox',
  NEEDS_INPUT: 'Needs your answer. Sent to your Inbox',
  FAILED: "Couldn't finish this application",
  RATE_LIMITED: 'Busy right now. We will try again later',
  SET_ASIDE: 'Left in your matches: the form needs you',
  SKIPPED: 'Skipped',
  INTERVIEWING: 'Moved to interviews',
  OFFERED: 'You received an offer',
  REJECTED: 'The company passed on this one',
  WITHDRAWN: 'You withdrew',
  SCREENING: 'Under review by the company',
};

/** A short, plain sentence for a timeline row. Free-text details are only kept when they are human-readable. */
export function timelineText(e: Pick<TimelineEntry, 'status' | 'details'>): string {
  const key = (e.status || '').toUpperCase();
  const base = TIMELINE_COPY[key] ?? 'Update';
  if (key === 'SKIPPED') return e.details?.startsWith('The form asks you to ') ? e.details : skipReason(e.details) ?? base;
  if (key === 'FAILED') return `${base}. ${plainFailureReason(e.details)}`;
  // Written by us (never by a job site), so safe to show as is: "Resume sent: ..."
  if (['RESUME', 'TAILORED', 'USER', 'OUTREACH'].includes(key) && e.details) return e.details;
  return base;
}

const SCORED_BY: Record<string, string> = { ai: 'AI', similarity: 'comparing it with your resume', rules: 'comparing skills and titles', local: 'the model on your computer, to be checked again' };

/** Newest-first list of what happened, for the detail drawer, down to how the job was found. */
export function plainTimeline(
  app: Pick<Application, 'timeline'> & Partial<Pick<Application, 'createdAt' | 'matchScore' | 'matchSource'>>,
): { id: string; text: string; at: string; automated: boolean }[] {
  const events = (app.timeline ?? []).map((e) => ({ id: e.id, text: timelineText(e), at: e.createdAt, automated: e.automated }));
  const found = (app.timeline ?? []).some((e) => (e.status || '').toUpperCase() === 'MATCHED');
  if (!found && app.createdAt) {
    const scored = app.matchScore != null && app.matchSource ? `, scored ${app.matchScore} by ${SCORED_BY[app.matchSource] ?? 'us'}` : '';
    events.push({ id: 'found', text: `Found as a match for you${scored}`, at: app.createdAt, automated: true });
  }
  return events;
}

export function groupByStage<T extends StageFields>(items: T[]): Record<Stage, T[]> {
  const out = Object.fromEntries(STAGES.map((s) => [s.id, [] as T[]])) as Record<Stage, T[]>;
  for (const it of items) out[stageOfApp(it)].push(it);
  return out;
}

export type ScoreTone = 'great' | 'good' | 'fair';
export function scoreTone(score: number | null | undefined): ScoreTone {
  if (score == null) return 'fair';
  return score >= 80 ? 'great' : score >= 60 ? 'good' : 'fair';
}

/** Which resume went out with the application, from the newest "Resume sent" timeline entry. */
export function resumeSentLine(app: Pick<Application, 'timeline'>): string | null {
  const e = (app.timeline ?? []).find((t) => (t.status || '').toUpperCase() === 'RESUME' && t.details);
  return e?.details ?? null;
}

/** Whether a failure screenshot was saved for this application. */
export function hasScreenshots(app: Pick<Application, 'timeline'>): boolean {
  return (app.timeline ?? []).some((t) => (t.status || '').toUpperCase() === 'SCREENSHOT');
}
