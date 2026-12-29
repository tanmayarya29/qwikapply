/**
 * Picking a dropdown option for an answer. Every rule needs exactly one option to fit: a wrong option goes to a real
 * employer, so anything unclear returns null and the user is asked.
 */

const lower = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
const squash = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}+#]/gu, '');
const words = (s: string) => new Set(s.toLowerCase().replace(/['’]/g, '').split(/[^\p{L}\p{N}+#]+/u).filter(Boolean));
/** "India (+91)" and "Male (he/him)" without their extras. */
const core = (s: string) => squash(s.replace(/\([^)]*\)/g, ' ').replace(/\+\s?\d{1,4}\b/g, ' '));

const NEGATIONS = ['no', 'not', 'never', 'none', 'dont', 'wont', 'cannot', 'cant', 'without', 'neither'];
const negated = (w: Set<string>) => NEGATIONS.some((n) => w.has(n));

export function isPlaceholderOption(option: string): boolean {
  return /^[-–—.\s]*(?:(?:please )?(?:select|choose)(?: (?:an? option|one|\.\.\.|…))?)?[-–—.…\s]*$/i.test(option);
}

function dialCode(s: string): string | null {
  return /\+\s?(\d{1,4})\b/.exec(s)?.[1] ?? null;
}

/** The option whose range contains n ("3-5 years", "5+", "less than 2", "Above 7", "4"). */
export function matchNumberOption(n: number, options: string[], opts?: { preferUpperOnBoundary?: boolean }): string | null {
  const parse = (o: string) => {
    const s = o.toLowerCase().replace(/(\d),(?=\d{3})/g, '$1');
    const nums = (s.match(/\d+(?:\.\d+)?/g) ?? []).map(Number);
    return { o, s, nums };
  };
  const hits = options.map(parse).filter(({ s, nums }) => {
    if (!nums.length) return n === 0 && /\b(?:none|fresher|no experience|immediate(?:ly)?)\b/.test(s);
    if (nums.length >= 2) return n >= nums[0] && n <= nums[1];
    if (/less than|under|below|<|fewer|up to/.test(s)) return /up to/.test(s) ? n <= nums[0] : n < nums[0];
    if (/more than|over|above|>/.test(s) && !/\+|(?:and|or) above/.test(s)) return n > nums[0];
    if (/\+|or more|at least|(?:and|or) above/.test(s)) return n >= nums[0];
    return n === nums[0];
  });
  if (hits.length === 1) return hits[0].o;
  // Opt-in for contiguous salary brackets (e.g. "3,000,000 - 4,000,000" and "4,000,000 - 5,000,000"):
  // follow half-open [lo, hi) when exactly one range starts at n. Generic calls keep null on ambiguity.
  if (opts?.preferUpperOnBoundary && hits.length > 1 && hits.every((h) => h.nums.length >= 2)) {
    const startsHere = hits.filter((h) => h.nums[0] === n);
    if (startsHere.length === 1) return startsHere[0].o;
  }
  return null;
}

/** The option for a number of days, where options may count in weeks or months ("1 month", "3 months and above"). */
export function matchDaysOption(days: number, options: string[]): string | null {
  const hits = options.filter((o) => {
    const unit = /\bmonths?\b/i.test(o) ? 30 : /\bweeks?\b/i.test(o) ? 7 : 1;
    return matchNumberOption(days, [o.replace(/\d+(?:\.\d+)?/g, (d) => String(Number(d) * unit))]) !== null;
  });
  if (hits.length) return hits.length === 1 ? hits[0] : null;
  // 30 days falls between "up to 4 weeks" and "5-8 weeks": the fifth week has begun.
  const weeks = options.filter((o) => /\bweeks?\b/i.test(o));
  return weeks.length > 1 && days % 7 ? matchNumberOption(Math.ceil(days / 7), weeks) : null;
}

export function matchOption(answer: string, options: string[]): string | null {
  const real = options.filter((o) => !isPlaceholderOption(o));
  const only = (test: (o: string) => boolean): string | null | undefined => {
    const hits = real.filter(test);
    return hits.length === 1 ? hits[0] : hits.length ? null : undefined;
  };
  if (!lower(answer) || !real.length) return null;

  const rules: ((o: string) => boolean)[] = [(o) => lower(o) === lower(answer)];
  if (squash(answer)) rules.push((o) => squash(o) === squash(answer));
  if (core(answer)) rules.push((o) => core(o) === core(answer));
  for (const rule of rules) {
    const hit = only(rule);
    if (hit !== undefined) return hit;
  }

  const dial = /^\+\s?\d{1,4}$/.test(answer.trim()) ? dialCode(answer) : null;
  if (dial) return only((o) => dialCode(o) === dial) ?? null;

  const amount = /^(\d+(?:\.\d+)?)\s*(?:\+|years?|yrs?|months?|days?)?$/i.exec(answer.trim());
  if (amount) return matchNumberOption(Number(amount[1]), real);

  // Whole words only ("India" is not in "British Indian Ocean Territory"), and never across a "not".
  const a = words(answer);
  return only((o) => {
    const b = words(o);
    if (!b.size || negated(a) !== negated(b)) return false;
    const [small, big] = a.size <= b.size ? [a, b] : [b, a];
    return [...small].every((w) => big.has(w));
  }) ?? null;
}
