/** Jobs already opened, so "Fill next job" moves on instead of going round. */
export const OPENED_KEY = 'linkedInOpened';
const KEEP = 200;

export const withOpened = (opened: string[], url: string): string[] => [...opened.filter((u) => u !== url), url].slice(-KEEP);

/** A press on "Fill next job" that is still on its way. url null: the search is opening, and picks the job. */
export interface Going {
  tabId: number;
  url: string | null;
  at: number;
}
export const GOING_KEY = 'linkedInGoing';
const GOING_MS = 2 * 60_000;

/** What the press asked of the job that just opened: fill it, choose one from the search, or nothing. */
export function arrival(going: Going | undefined, tabId: number, url: string, now: number): 'fill' | 'choose' | null {
  if (!going || going.tabId !== tabId || now - going.at > GOING_MS) return null;
  if (going.url === null) return 'choose';
  return going.url === url ? 'fill' : null;
}
