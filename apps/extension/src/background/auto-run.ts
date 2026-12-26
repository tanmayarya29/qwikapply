import type { ReachRunState } from '../shared/types';

/**
 * Working through LinkedIn without a press, for a user who turned that on in Settings after its warning. One job at a
 * time, in a tab of its own that the user can see and close. The server decides whether a job may start now.
 */
export const RUN_KEY = 'linkedInAutoRun';
export const REST_KEY = 'linkedInAutoRest';
/** The same for writing to people, which has nothing to do when applying does, and the other way round. */
export const REACH_REST_KEY = 'linkedInReachRest';
/** Jobs tried again after the user answered their questions: once each, as the job may be closed by now. */
export const RETRIED_KEY = 'linkedInRetried';
export const TRY_EVERY_MIN = 5;
/** Longer than any form takes: after this the tab is given up. */
export const RUN_MS = 12 * 60_000;
/** Jobs passed over in one run before it rests. */
export const MAX_PASSED = 8;

export interface AutoRun {
  tabId: number;
  at: number;
  passed: number;
  /** Set when the tab is there to write to someone. */
  reach?: ReachRunState;
}

/** done: one job was dealt with. empty: nothing suitable now. closed: the user closed the tab. stopped: LinkedIn stepped in, or the page is not as expected. */
export type RunEnd = 'done' | 'empty' | 'closed' | 'stopped';
const REST_MIN: Record<RunEnd, number> = { done: 0, empty: 60, closed: 60, stopped: 180 };
export const restUntil = (end: RunEnd, now: number) => now + REST_MIN[end] * 60_000;

/** Which of the two rests after a run. Where LinkedIn or the user stepped in, both do. */
export const restsAfter = (end: RunEnd, reach: boolean) => (end === 'closed' || end === 'stopped' ? [REST_KEY, REACH_REST_KEY] : [reach ? REACH_REST_KEY : REST_KEY]);

/** What to do when it is time to look: leave the run alone, give it up first, or start. */
export function nextStep(run: AutoRun | undefined, rest: number | undefined, now: number): 'wait' | 'replace' | 'start' {
  if (run) return now - run.at < RUN_MS ? 'wait' : 'replace';
  return rest && rest > now ? 'wait' : 'start';
}
