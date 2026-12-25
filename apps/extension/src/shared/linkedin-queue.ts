import type { LinkedInQueue } from './types';

/** Jobs already opened from the list, so "Next job" moves on instead of going round. */
export const OPENED_KEY = 'linkedInOpened';
const KEEP = 200;

/** Where "Next job" goes: the best job not opened yet, or LinkedIn's own search when there is none left. */
export function nextStop(queue: Pick<LinkedInQueue, 'jobs' | 'searchUrl'>, opened: string[]): string {
  return queue.jobs.find((j) => !opened.includes(j.url))?.url ?? queue.searchUrl;
}

export const withOpened = (opened: string[], url: string): string[] => [...opened.filter((u) => u !== url), url].slice(-KEEP);
