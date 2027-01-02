/** Turning raw form labels into the question a person would read, and spotting labels that are not questions. */

/** Drops framework ids, numbering, helper text and required/optional markers. The wording itself is kept. */
export function cleanQuestionText(raw: string | null | undefined): string {
  return (raw ?? '')
    .replace(/«[^»]{0,16}»/g, ' ') // React ids such as «r16»
    .replace(/(?<![A-Za-z0-9]):r(?:[0-9a-z]{0,7}\d[0-9a-z]{0,7}|[0-9a-z]{1,2}):/gi, ' ') // useId, e.g. :r3:
    .replace(/^\s*\d{1,2}[.)]\s+/, '') // "4. Why us?"
    .replace(/\(\s*(?:required|optional|select an? option|select one|choose one)\s*\)/gi, ' ')
    .replace(/(?:single|multi)[\s-]*line text\b\.?/gi, ' ')
    .replace(/(?:no location found\.?|try entering a different location\.?)/gi, ' ')
    .replace(/(?<=[a-z])Loading\b.*$/, ' ') // "LocationLoading"
    .replace(/[*✱＊∗※]+/g, ' ')
    .replace(/\s+/g, ' ')
    .replace(/\s*[-–:]?\s*\b(?:required|optional)\s*$/i, '')
    .trim();
}

const HUMAN_CHECK = /\b(?:h|re)?captcha\b|\bturnstile\b|\b(?:verify|confirm) (?:that )?you(?:'re| are) (?:a )?human\b|\bi(?:'m| am) (?:not a robot|(?:a )?human)\b/i;
const ONE_TIME_CODE = /\b(?:verification|security|one[- ]time|sms|authentication) (?:code|pin|password|passcode)\b|\b(?:otp|2fa|mfa)\b|\bdigit \d+ of \d+\b/i;
/** Hidden traps for bots. Filling one gets a real application thrown away. */
const TRAP = /\bhoney ?pot\b|\bbeecatcher\b|\brobots only\b|\bbot[-_ ]?(?:trap|check|field)\b|\b(?:leave|keep) (?:this |it )?(?:field |box )?(?:blank|empty)\b|\bdo not (?:fill|complete)\b|\bif you(?:'re| are) human\b/i;
const PAGE_CONTROL = /^(?:current )?step \d+(?: (?:of|\/) \d+)?$|^progress:? \d+ ?%|^(?:search|filter|sort)(?: (?:jobs?|by|roles?|openings|locations?|results))*$|^(?:select|change) (?:your )?language$|^(?:subscribe|job alerts?|newsletter)\b|\b(?:selector|dropdown|toggle) button\b/i;

/** What a job site's chat says before its first question. */
const GREETING = /\bthank(?:s| you) for (?:showing |your )interest\b|\banswer all (?:of )?the recruiter\W?s questions\b/i;

export type NotAQuestion = 'human_check' | 'one_time_code' | 'trap' | 'page_control' | 'greeting';

/** Why this field must be left alone; null when it is an ordinary question. */
export function notAQuestion(label: string | null | undefined, name?: string | null): NotAQuestion | null {
  const text = cleanQuestionText(label);
  const both = `${text} ${(name ?? '').replace(/[_-]+/g, ' ')}`;
  if (TRAP.test(both)) return 'trap';
  if (HUMAN_CHECK.test(both)) return 'human_check';
  if (ONE_TIME_CODE.test(text)) return 'one_time_code';
  if (GREETING.test(text) && !text.includes('?')) return 'greeting';
  return PAGE_CONTROL.test(text) ? 'page_control' : null;
}

/** Removes a select's own options from the end of a label that wrapped it ("CountryIndiaUSA" becomes "Country"). */
export function stripOptionDump(label: string, options: string[] = []): string {
  const text = label.replace(/\s+/g, ' ').trim();
  const known = options.map((o) => o.replace(/\s+/g, ' ').trim()).filter((o) => o.length > 1).sort((a, b) => b.length - a.length);
  let rest = text;
  let removed = 0;
  for (;;) {
    const hit = known.find((o) => rest.toLowerCase().endsWith(o.toLowerCase()));
    if (!hit) break;
    rest = rest.slice(0, rest.length - hit.length).trim();
    removed++;
  }
  // One trailing option can be part of the question itself; two or more is the list.
  return removed >= 2 && rest ? rest : text;
}
