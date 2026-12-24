/**
 * What a job post itself says about visa sponsorship. Reads only plain statements and keeps the sentence, so the user can
 * see the employer's own words. No imports beyond the country list, no I/O. Says nothing when the post says nothing.
 */
import { countriesIn } from '../modules/matching/places';

/** offered: the employer says it sponsors. relocation: help with moving, visas not mentioned. unlikely: it says no, or prefers people who need none. */
export type SponsorshipSays = 'offered' | 'relocation' | 'unlikely';

export interface SponsorshipReading {
  says: SponsorshipSays;
  quote: string;
}

const QUOTE_MAX = 300;
const TOPIC = /sponsor|visas?\b|work permit|h-?1b|relocat|right to work|work rights|work authori[sz]ation/i;
/** Business sponsors, card schemes and export licences are not about hiring someone from abroad. */
const OTHER_MEANING = /\b(?:executive|stakeholder|c-suite|c-level|technical|event|sales|project|programme?|bank) sponsor|\bsponsor banks?\b|sponsorship (?:across|from)\b|export (?:laws|licen[sc]e)|\bvisa (?:and|or|,|&) ?mastercard|mastercard/i;
const HIRING = /visa|immigration|work (?:permit|authori[sz]|rights)|h-?1b|employment|right to work|authori[sz]ed|eligible|candidates?|applicants?|\b(?:role|position)\b/i;

const NOT_BEFORE = /(?:\b(?:not|unable|cannot|no|without|never)\b|n[’']t\b)[^.]{0,70}(?:\bsponsor|\bvisa (?:support|assistance))/i;
const NOT_AFTER = /\bsponsor\w*[^.]{0,30}(?:\b(?:not|unavailable|cannot)\b|n[’']t\b)/i;
/** "Candidates needing visa sponsorship will not be considered." */
const NEED_NOT_APPLY = /\b(?:need(?:ing)?|requir(?:e|ing))\b[^.]{0,30}\bsponsorship\b[^.]{0,80}\b(?:not|cannot)\b/i;
const MUST_HAVE_RIGHT = /\b(?:must|need to|required to|should)\b[^.]{0,30}\b(?:already|currently?|existing|valid)\b[^.]{0,40}\b(?:right to work|work (?:permit|rights|authori[sz]ation|visa))/i;
const SPONSOR_HEADING = /^\W*(?:visa )?sponsorship\W+applicants must have the (?:legal )?right to work/i;
/** "We aren't able to sponsor every role" still means the employer sponsors. */
const NOT_ALWAYS = /\b(?:every|all) (?:roles?|positions?|candidates?|applicants?)/i;
/** "If you do not have a visa, we will sponsor one": the "not" is about the reader. */
const READER_HAS_NONE = /\b(?:if you )?(?:do not|don[’']t) (?:currently |already |yet )?have\b/gi;

const OFFERS = [
  /\b(?:we|company|will|can|do|able to|happy to)\b[^.]{0,40}\bsponsor\w*[^.]{0,40}\b(?:visas?|work permits?|h-?1b|immigration)\b/i,
  /\b(?:visa|immigration|work permit)s?\b(?: (?:and|&|\/) relocation)? ?(?:sponsorship|support|assistance|help|sponsored)\b/i,
  /\brelocation (?:and|&) visa\b/i,
  /\b(?:sponsorship|work permit) (?:is |will be )?(?:available|offered|provided)\b/i,
];
/** Said outright. It wins over a "not" later in the sentence, as in "We can sponsor visas for the UK (not Spain)". */
const OUTRIGHT = /\b(?:we|company)(?: can| do| will| are able to| are happy to|[’']re able to)? sponsor\b/i;
/** Moving an existing visa is no use to someone who has none. */
const TRANSFERS_ONLY = /\bvisa transfers?\b|\btransfers? of (?:your |an? )?(?:existing )?visa/i;
const RELOCATION = /\brelocation (?:support|assistance|package|help|expenses?|allowance|is|bonus)?[^.]{0,30}\b(?:provided|offered|available|support|assistance|package|allowance|coverage)|\boffers? relocation\b/i;
const RELOCATION_NOT = /\bnot\b|\bno relocation|n[’']t\b|\bunable\b|\bwithout\b|\bmay be\b|\bonly if\b|\bdomestic\b/i;

const sentences = (text: string) =>
  text
    .split(/\n+|(?<=[.!?])\s+(?=[^a-z])|(?<=[a-z][.!?])(?=[A-Z])/)
    .map((s) => s.replace(/\s+/g, ' ').trim())
    .filter((s) => s && TOPIC.test(s) && !s.endsWith('?'));

/** The part of a long line around the match, so a benefits list does not become a 2,000-character quote. */
function quote(s: string, at: number): string {
  if (s.length <= QUOTE_MAX) return s;
  const start = Math.max(0, Math.min(at - 30, s.length - QUOTE_MAX));
  const cut = s.slice(start, start + QUOTE_MAX);
  return `${start > 0 ? '…' : ''}${cut.replace(start > 0 ? /^\S*\s/ : /^/, '').replace(/\s\S*$/, '')}…`;
}

/**
 * `jobCountries` comes from the job's location. A sentence about other countries ("we can sponsor visas to Germany",
 * "no new H-1B visas") is ignored for a job that is somewhere else.
 */
export function readSponsorship(description: string | null | undefined, jobCountries: ReadonlySet<string> = new Set()): SponsorshipReading | null {
  let offered: SponsorshipReading | null = null;
  let relocation: SponsorshipReading | null = null;
  let unlikely: SponsorshipReading | null = null;
  for (const s of sentences(description ?? '')) {
    if (OTHER_MEANING.test(s)) continue;
    const about = countriesIn(s);
    if (/h-?1b/i.test(s)) about.add('united states');
    if (jobCountries.size && about.size && ![...about].some((c) => jobCountries.has(c))) continue;

    const plain = s.replace(READER_HAS_NONE, ' ');
    const no = [NOT_BEFORE, NOT_AFTER, NEED_NOT_APPLY, MUST_HAVE_RIGHT, SPONSOR_HEADING].map((re) => re.exec(plain)).find(Boolean);
    const yes = OFFERS.map((re) => re.exec(plain)).find(Boolean);
    if (no && HIRING.test(s) && !OUTRIGHT.test(plain)) {
      if (!NOT_ALWAYS.test(s)) unlikely ??= { says: 'unlikely', quote: quote(s, no.index) };
    } else if (yes && !TRANSFERS_ONLY.test(s)) {
      offered ??= { says: 'offered', quote: quote(s, yes.index) };
    } else {
      const move = RELOCATION.exec(s);
      if (move && !RELOCATION_NOT.test(s)) relocation ??= { says: 'relocation', quote: quote(s, move.index) };
    }
  }
  return unlikely ?? offered ?? relocation;
}
