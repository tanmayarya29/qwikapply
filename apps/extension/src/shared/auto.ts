import type { AutoInfo, ScanLimits, Task } from './types';

export const AUTO_ENABLED_KEY = 'autoEnabled';
export const AUTO_PAUSED_KEY = 'autoPaused';
export const AUTO_RUN_KEY = 'autoRun';
export const AUTO_LAST_KEY = 'autoLast';
export const AUTO_NEXT_KEY = 'autoNextAt';
export const AUTO_INFO_KEY = 'autoInfo';
export const EXT_TABS_KEY = 'extTabs';
export const AUTO_ALARM = 'qwikapply-auto-poll';
export const AUTO_WATCHDOG = 'qwikapply-auto-watchdog';
/** A single run may not take longer than this; after it the worker abandons the tab. */
export const RUN_TIMEOUT_MS = 6 * 60 * 1000;

/** Which tasks the automatic runner may touch: LinkedIn jobs the server cleared for auto-submit. */
export function pickNextTask(tasks: Task[]): Task | null {
  return tasks.find((t) => t.platform === 'linkedin' && t.autoSubmit?.allowed === true && /^https:\/\/([a-z0-9-]+\.)*linkedin\.com\//i.test(t.url)) ?? null;
}

/** Random gap (ms) between two applications, within the server-provided window (default 4-7 minutes). */
export function gapMs(gap: { min: number; max: number } | undefined, rand: () => number = Math.random): number {
  const min = Math.max(60, gap?.min ?? 240);
  const max = Math.max(min, gap?.max ?? 420);
  return Math.round((min + rand() * (max - min)) * 1000);
}

/** True when the runner may start a new application now. */
export function mayStart(s: { enabled: boolean; paused: boolean; running: boolean; nextAt: number | null; now: number }): boolean {
  return s.enabled && !s.paused && !s.running && (s.nextAt === null || s.now >= s.nextAt);
}

/** Asks the server to record/clear the opt-in; resolves to the state the server confirmed (local state must follow it). */
export async function setServerAutoConsent(post: (enabled: boolean) => Promise<{ enabled: boolean }>, enabled: boolean): Promise<boolean> {
  const r = await post(enabled);
  return r?.enabled === true;
}

/** Server wins: the local toggle to apply when the server reports its state, or null when nothing needs changing. */
export function reconcileEnabled(local: boolean | undefined, serverConsented: boolean | undefined): boolean | null {
  if (typeof serverConsented !== 'boolean') return null; // older server: keep local
  return !!local === serverConsented ? null : serverConsented;
}

/** The server's extensionTabs control: 2 lets a scan and an application each use their own background tab at once. */
export function tabsFrom(v: unknown): 1 | 2 {
  return v === 2 ? 2 : 1;
}

/** With one tab everything is sequential (a scan and an application never overlap); with two they may. */
export function mayOverlap(tabs: unknown): boolean {
  return tabsFrom(tabs) === 2;
}

/** The read-only lines the popup shows: what the server currently allows for this user. */
export function describeLimits(info: AutoInfo | null | undefined, scan: ScanLimits | null | undefined): string[] {
  const lines: string[] = [];
  if (info) {
    if (info.linkedinApplyEnabled === false) lines.push('LinkedIn applying: off (tasks are left for you to fill in)');
    else {
      const cap = info.linkedinCap != null ? Math.min(info.linkedinCap, info.dailyCap || info.linkedinCap) : info.dailyCap;
      const gap = info.minGapSeconds;
      lines.push(`LinkedIn applying: up to ${cap} a day${gap ? `, about ${fmtGap(gap.min)} to ${fmtGap(gap.max)} apart` : ''}`);
    }
    lines.push(`Browser tabs: ${tabsFrom(info.extensionTabs)} (${mayOverlap(info.extensionTabs) ? 'a scan can run while applying' : 'one thing at a time'})`);
  }
  if (scan) lines.push(`Scans: up to ${scan.maxScansPerDay} a day, at least ${fmtMinutes(scan.minGapMinutes)} apart, ${scan.maxPagesPerSearch} page${scan.maxPagesPerSearch === 1 ? '' : 's'} per search`);
  return lines;
}

function fmtGap(seconds: number): string {
  return seconds >= 120 ? `${Math.round(seconds / 60)} min` : `${seconds} s`;
}
function fmtMinutes(m: number): string {
  return m >= 120 && m % 60 === 0 ? `${m / 60} h` : `${m} min`;
}
