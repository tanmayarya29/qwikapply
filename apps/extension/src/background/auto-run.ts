import type { ProfileRunState, ReachRunState, RunJob } from '../shared/types';

/**
 * Working through LinkedIn without a press, for a user who turned that on in Settings after its warning. One job at a
 * time, in a tab of its own that the user can see and close. The server decides whether a job may start now.
 */
export const RUN_KEY = 'linkedInAutoRun';
export const REST_KEY = 'linkedInAutoRest';
/** The same for writing to people, which has nothing to do when applying does, and the other way round. */
export const REACH_REST_KEY = 'linkedInReachRest';
export const PROFILE_REST_KEY = 'linkedInProfileRest';
/** Jobs tried again after the user answered their questions: once each, as the job may be closed by now. */
export const RETRIED_KEY = 'linkedInRetried';
/** Whose turn it is: LinkedIn's picks or the search, and which of the picks. */
export const LIST_KEY = 'linkedInListTurn';
export const PICK_KEY = 'linkedInPickTurn';
export const JOBS_HOME = 'https://www.linkedin.com/jobs/';
export const TRY_EVERY_MIN = 5;
/** Longer than any form takes: after this the tab is given up. */
export const RUN_MS = 30 * 60_000;
/** Jobs passed over in one run before it rests. */
export const MAX_PASSED = 8;

export interface AutoRun {
  tabId: number;
  at: number;
  passed: number;
  /** Last LinkedIn URL navigated to by this run (for diagnosing 404 redirects). */
  lastNavUrl?: string;
  /** Whether this run already recovered once from a LinkedIn /404/ redirect. */
  recovered404?: boolean;
  /** What came of each job so far. */
  jobs?: RunJob[];
  /** Set when the tab is there to write to someone. */
  reach?: ReachRunState;
  /** Set when the tab is there to read the user's own profile. */
  profile?: ProfileRunState;
}

/** done: one job was dealt with. empty: nothing suitable now. closed: the user closed the tab. stopped: LinkedIn stepped in, or the page is not as expected. */
export type RunEnd = 'done' | 'empty' | 'closed' | 'stopped';
const REST_MIN: Record<RunEnd, number> = { done: 0, empty: 60, closed: 60, stopped: 180 };
export const restUntil = (end: RunEnd, now: number) => now + REST_MIN[end] * 60_000;

/** What rests after a run. Where LinkedIn or the user stepped in, everything does. */
export const restsAfter = (end: RunEnd, run: Pick<AutoRun, 'reach' | 'profile'>) =>
  end === 'closed' || end === 'stopped' ? [REST_KEY, REACH_REST_KEY, PROFILE_REST_KEY] : [run.reach ? REACH_REST_KEY : run.profile ? PROFILE_REST_KEY : REST_KEY];

/** What to do when it is time to look: leave the run alone, give it up first, or start. */
export function nextStep(run: AutoRun | undefined, rest: number | undefined, now: number): 'wait' | 'replace' | 'start' {
  if (run) return now - run.at < RUN_MS ? 'wait' : 'replace';
  return rest && rest > now ? 'wait' : 'start';
}

/** The page a run starts on. The search drops its "Easy Apply" filter: company sites count here too. */
export function listToOpen(searchUrl: string, turn: number): string {
  if (turn % 3 !== 2) return JOBS_HOME;
  const u = new URL(searchUrl);
  u.searchParams.delete('f_AL');
  return u.href;
}
