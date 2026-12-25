import { placeKey } from '../jobs/same-job';
import { companyKeys } from '../linkedin-connections/company-names';
import { normalizeQuestion } from '../profile/answer-resolver';

/** Alert emails shorten long names: "Senior Software Engineer (Fron...". */
const CUT = /\s*(?:\.{2,}|…)[.…]*\s*$/;
export const isCut = (s: string) => CUT.test(s);
export const withoutCut = (s: string) => s.replace(CUT, '').trim();

/** One company under two spellings. A shortened name is not enough to say so. */
export function sameCompany(a: string | null, b: string | null): boolean {
  if (!a || !b || isCut(a) || isCut(b)) return false;
  const key = companyKeys(a)?.key;
  return !!key && key === companyKeys(b)?.key;
}

export function sameTitle(fromEmail: string, title: string): boolean {
  const wanted = normalizeQuestion(withoutCut(fromEmail));
  const full = normalizeQuestion(title);
  if (!wanted) return false;
  // Too little of a shortened title could be any job at the company.
  return isCut(fromEmail) ? wanted.length >= 15 && full.startsWith(wanted) : wanted === full;
}

/** The email names one or more cities; the posting must be in one of them. */
export function placesMeet(fromEmail: string | null, posting: string | null): boolean {
  if (!fromEmail) return true;
  const there = placeKey(posting).split('|');
  return placeKey(fromEmail).split('|').some((p) => there.includes(p));
}
