import { cleanQuestionText } from './question-text';

/**
 * Questions only the user may answer, on the employer's own page. We never store an answer to them, never suggest one
 * and never fill one, in any mode.
 */
export type UserOnlyKind = 'demographic' | 'work_eligibility' | 'legal' | 'signature' | 'terms';

const RULES: [UserOnlyKind, RegExp][] = [
  ['signature', /\bsignature\b|\be ?sign\b|\bsign (?:here|below)\b|\btype your (?:full |legal )*name (?:to|as|below)\b|\bby typing your\b|\bnon disclosure agreement\b|\bnda\b|\bi (?:hereby )?(?:certify|attest|declare)\b|\bi hereby\b|\bindicate your agreement\b/],
  ['demographic', /\bhispanic\b|\blatin[oax]\b|\bsexual orientation\b|\blgbt\w*|\btransgender\b|\bveteran\b|\bmilitary (?:status|service)\b|\bdisabilit\w+|\bdisabled\b|\brace\b(?! conditions?\b)|\bracial\b|\bethnic\w*|\bgender\b|\b(?:your|legal) sex\b|^sex$|\bidentify as\b|\bpronouns?\b|\beeo\w*|\bequal (?:employment )?opportunity\b|\bself identif\w+|\bmarital status\b|\breligio\w+|\bcaste\b|\bpregnan\w+|\bdate of birth\b|\bbirth ?date\b|\bdob\b|\bhow old are you\b|^(?:your )?age(?: (?:group|range))?$|\bneurodiver\w+/],
  ['work_eligibility', /\bauthori[sz]ed\b.*\bwork\b|\b(?:legally|legal right|right|eligible|eligibility|permitted|entitled) (?:\w+ ){0,3}(?:to )?work\b|\bwork\b (?:\w+ )?(?:authori[sz]ation|permit|eligibility|visa)\b|\bvisa\b|\bsponsor(?:ship|ed)?\b|\bcitizen(?:s|ship)?\b|\bnationality\b|\bimmigration\b|\bpermanent residen\w+|\bgreen card\b|\bpassport\b|\bemployment authori[sz]ation\b|\bh1b\b|\bh 1b\b/],
  ['legal', /\bcriminal\b|\bconvict\w*|\bfelon\w*|\bmisdemeano\w+|\bbackground (?:check|screening|verification)\b|\bdrug (?:test|screen)\w*|\bnon (?:compete|solicit\w*)\b|\brestrictive covenant\w*|\bsecurity clearance\b|\bexport control\w*|\bgovernment official\b|\bpublic official\b|\bdebarred\b|\bsanction(?:s|ed)\b|\blawsuit\b|\blitigation\b|\b(?:18|eighteen) years (?:of age|or older|old)\b|\bover (?:18|the age of)\b|\bat least 18\b/],
  ['terms', /\bi (?:have read|agree|accept|consent|acknowledge|understand)\b|\backnowledg\w*|\bconsent\b|\bterms (?:and|of|condition)\w*|\bprivacy (?:notice|policy|statement)\b|\bdata protection\b|\bgdpr\b/],
];

const plain = (s: string) =>
  s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function userOnlyKind(label: string | null | undefined, key?: string | null): UserOnlyKind | null {
  const texts = [plain(cleanQuestionText(label)), plain((key ?? '').replace(/([a-z])([A-Z])/g, '$1 $2'))].filter(Boolean);
  for (const [kind, re] of RULES) if (texts.some((t) => re.test(t))) return kind;
  return null;
}

export const isUserOnly = (label: string | null | undefined, key?: string | null): boolean => userOnlyKind(label, key) !== null;
