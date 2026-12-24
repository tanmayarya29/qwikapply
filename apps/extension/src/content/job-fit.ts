import { checkEligibility } from '../shared/eligibility';
import { keywordProblem } from '../shared/linkedin';
import type { EasyApplyStatus } from '../shared/types';
import { readJobDescription } from './job-text';

/** Why filling should not start on this page, or null. Reads the page the user is looking at and nothing else. */
export function pageProblem(status: EasyApplyStatus, title: string): string | null {
  if (!status.rules) return null;
  const description = readJobDescription(document);
  if (!description) return null;
  const verdict = checkEligibility({ title, description }, status.rules);
  const why = verdict.eligible ? keywordProblem(`${title}\n${description}`, status.rules) : verdict.reason;
  return why ? `This job does not fit your settings: ${why}. To fill it anyway, turn off “Only jobs that fit” in Settings.` : null;
}
