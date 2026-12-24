import { linkedinGapWindow } from '../autopilot/automation-controls';
import { evaluateCandidate } from '../autopilot/autopilot-policy';
import type { PolicyCandidate, PolicyCounters, PolicySettings } from '../autopilot/autopilot-policy';

/** Default per-day cap for LinkedIn applications made through the extension (a user's own perPlatformDailyCap wins). */
export const LINKEDIN_DEFAULT_DAILY_CAP = 15;
/** Platforms the extension may auto-submit on. Workday/Indeed stay manual (autofill only). */
export const AUTO_SUBMIT_PLATFORMS = ['linkedin'];

export type AutoSubmitCode =
  | 'ok'
  | 'not_supported'
  | 'linkedin_disabled'
  | 'paused'
  | 'dry_run'
  | 'needs_approval'
  | 'skip'
  | 'defer'
  | 'no_settings'
  | 'no_auto_consent';

export interface AutoSubmitDecision {
  allowed: boolean;
  code: AutoSubmitCode;
  reason: string;
  /** When a deferred task becomes eligible again (hours / daily cap). */
  retryAt?: Date;
}

export type AutoSubmitSettings = PolicySettings & {
  dryRun?: boolean;
  /** Per-user controls; absent (older rows/tests) means the defaults. */
  linkedinApplyEnabled?: boolean;
  linkedinDailyCap?: number;
  linkedinMinGapSeconds?: number;
  extensionTabs?: number;
};

/** Applies the user's LinkedIn daily cap (default 15) unless the user set their own for that platform. */
export function withPlatformDefaults(settings: AutoSubmitSettings): AutoSubmitSettings {
  const caps =
    settings.perPlatformDailyCap && typeof settings.perPlatformDailyCap === 'object'
      ? { ...(settings.perPlatformDailyCap as Record<string, unknown>) }
      : {};
  if (typeof caps.linkedin !== 'number') caps.linkedin = typeof settings.linkedinDailyCap === 'number' ? settings.linkedinDailyCap : LINKEDIN_DEFAULT_DAILY_CAP;
  return { ...settings, perPlatformDailyCap: caps };
}

/**
 * May the extension click the final Submit for this application, hands-off? Pure.
 * Same policy as the server runner (mode, min score, caps, hours, pause, dry run). In review mode (or auto_threshold
 * below the threshold) the user must have approved it in the Inbox first.
 */
export function decideAutoSubmit(input: {
  settings: AutoSubmitSettings | null | undefined;
  candidate: PolicyCandidate;
  counters: PolicyCounters;
  approved: boolean;
  now: Date;
  /** The calling browser opted in to hands-off auto-apply (ExtensionDevice.autoApplyConsentedAt is set). */
  autoApplyConsented: boolean;
}): AutoSubmitDecision {
  const { settings, candidate, counters, approved, now, autoApplyConsented } = input;
  if (!settings) return { allowed: false, code: 'no_settings', reason: 'Autopilot settings are not available' };
  if (!autoApplyConsented) {
    return { allowed: false, code: 'no_auto_consent', reason: 'Auto-apply is not turned on for this browser' };
  }
  if (!AUTO_SUBMIT_PLATFORMS.includes(candidate.platform)) {
    return { allowed: false, code: 'not_supported', reason: `Auto-submit is not available for ${candidate.platform}` };
  }
  if (candidate.platform === 'linkedin' && settings.linkedinApplyEnabled === false) {
    return { allowed: false, code: 'linkedin_disabled', reason: 'LinkedIn auto-apply is turned off in Settings; fill these in manually' };
  }
  const verdict = evaluateCandidate(withPlatformDefaults(settings), candidate, counters, now);
  switch (verdict.decision) {
    case 'defer':
      return {
        allowed: false,
        code: settings.paused ? 'paused' : 'defer',
        reason: verdict.reason,
        ...(verdict.deferUntil ? { retryAt: verdict.deferUntil } : {}),
      };
    case 'skip':
      return { allowed: false, code: 'skip', reason: verdict.reason };
    case 'ask_approval':
      if (!approved) return { allowed: false, code: 'needs_approval', reason: verdict.reason };
      break;
    case 'apply':
      break;
  }
  if (settings.dryRun) {
    return { allowed: false, code: 'dry_run', reason: 'Dry run is on, so nothing is submitted' };
  }
  return { allowed: true, code: 'ok', reason: verdict.reason };
}

/**
 * Random pause window (seconds) the extension waits between two applications. From the user's linkedinMinGapSeconds
 * (the actual gap adds up to 75% more); without a value, the env/default window (4-7 minutes).
 */
export function minGapSeconds(env: NodeJS.ProcessEnv = process.env, userMinSeconds?: number | null): { min: number; max: number } {
  if (typeof userMinSeconds === 'number' && userMinSeconds > 0) return linkedinGapWindow(userMinSeconds);
  const num = (v: string | undefined, d: number) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.floor(Number(v)) : d);
  const min = num(env.EXTENSION_APPLY_GAP_MIN_SECONDS, 240);
  const max = Math.max(min, num(env.EXTENSION_APPLY_GAP_MAX_SECONDS, 420));
  return { min, max };
}
