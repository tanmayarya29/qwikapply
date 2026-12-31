import { cleanQuestionText } from './question-text';

/**
 * Questions only the user may answer, on the employer's own page. We never store an answer to them, never suggest one
 * and never fill one, in any mode.
 */
export type UserOnlyKind = 'demographic' | 'work_eligibility' | 'legal' | 'signature' | 'terms';

const RULES: [UserOnlyKind, RegExp][] = [
  ['signature', /\bsignature\b|\be ?sign\b|\bsign (?:here|below)\b|\btype your (?:full |legal )*name (?:to|as|below)\b|\bby typing your\b|\bnon disclosure agreement\b|\bnda\b|\bi (?:hereby )?(?:certify|attest|declare)\b|\bi hereby\b|\bindicate your agreement\b|\battestation\b/],
  ['demographic', /\bhispanic\b|\blatin[oax]\b|\bsexual orientation\b|\blgbt\w*|\btransgender\b|\bveteran\b|\bmilitary (?:status|service)\b|\bdisabilit\w+|\bdisabled\b|\braces?\b(?! conditions?\b)|\bracial\b|\bethnic\w*|\bgender\b|\b(?:your|legal) sex\b|^sex$|\bidentify as\b|\bpronouns?\b|\beeo\w*|\bequal (?:employment )?opportunity\b|\bself identif\w+|\bmarital status\b|\breligio\w+|\bcaste\b|\bpregnan\w+|\bdate of birth\b|\bbirth ?date\b|\bdob\b|\bhow old are you\b|^(?:your )?age(?: (?:group|range))?$|\bneurodiver\w+/],
  ['work_eligibility', /\bauthori[sz]ed\b.*\bwork\b|\b(?:legally|legal right|right|eligible|eligibility|permitted|entitled) (?:\w+ ){0,3}(?:to )?work\b|\bwork\b (?:\w+ )?(?:authori[sz]ation|permit|eligibility|visa)\b|\bvisa\b|\bsponsor(?:ship|ed)?\b|\bcitizen(?:s|ship)?\b|\bnationality\b|\bimmigration\b|\bpermanent residen\w+|\bgreen card\b|\bpassport\b|\bemployment authori[sz]ation\b|\bh1b\b|\bh 1b\b|\bauthori[sz]ation to work\b|\btax residen\w+|\bu ?s person\b|국적|비자/],
  ['legal', /\bcriminal\b|\bconflicts? of interest\b|\bsenior leader\b|\bconvict\w*|\bfelon\w*|\bmisdemeano\w+|\bbackground (?:check|screening|verification)\b|\bdrug (?:test|screen)\w*|\bnon (?:compete|solicit\w*)\b|\brestrictive covenant\w*|\b(?:security|hold a|active|levels of) clearance\b|\bexport control\w*|\bgovernment official\b|\bpublic official\b|\bdebarred\b|\bsanction(?:s|ed)\b|\blawsuit\b|\blitigation\b|\b(?:18|eighteen) years (?:of age|or older|old)\b|\bover (?:18|the age of)\b|\bat least 18\b|\bgovernment (?:entity|entities|agency|employee|employment)\b|\bpost employment restriction\w*|\bemployment agreements?\b|\b(?:cuba|north korea|syria)\b.*\b(?:cuba|iran|north korea|syria)\b/],
  ['terms', /\bi (?:have read|agree|accept|consent|acknowledge|understand)\b|\backnowledg\w*|\bconsent\b|\bterms (?:and|of|condition)\w*|\bprivacy (?:notice|policy|statement)\b|\bdata protection\b|\bgdpr\b|\barbitrat\w+|\bpersonal (?:data|information)\b|\bconfidential information\b|\bai policy\b|\bconsenting\b|\brefrain from\b|\bdo not use (?:any )?ai\b|\binformation (?:\w+ ){0,3}is (?:true|accurate|correct)\b|\bmetaview\b|\bbrighthire\b|\bnote ?taking\b|\b(?:record|transcribe)\w* (?:\w+ ){0,3}interviews?\b|동의|개인정보|\bnotetaker\w*/],
];

const plain = (s: string) =>
  s.toLowerCase().replace(/[’']/g, '').replace(/\bspon(?:s?or|ser|sour)(?=\w*\b)/g, 'sponsor').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** "I acknowledge this role is in the office three days a week": about where the user works, not about terms. */
const OFFICE_DAYS = /\b(?:in|from) (?:the |our |an )?office\b|\bhybrid (?:schedule|role|work)|\bon ?site\b/;
const ABOUT_DATA = /\bconsent\b|\bprivacy\b|\bpersonal (?:data|information)\b|\bterms (?:and|of)\b|\bpolicy\b|\bagreement\b/;
const isOfficeDays = (t: string) => OFFICE_DAYS.test(t) && !ABOUT_DATA.test(t);
/** "Full legal name as it appears on your passport" asks for a name, not passport details or work eligibility. */
const isLegalNameHint = (t: string) =>
  /\b(?:full )?legal name\b/.test(t)
  && !/\bpassport (?:number|no|num|id|copy|scan|photo|expiry|expiration|issue|issuing|country)\b|\b(?:visa|sponsor|citizen|immigration|nationality|work authori[sz]ation|work permit|eligib\w* to work)\b/.test(t);

/** "I agree", "Acknowledge/Confirm", "I have read ...": the only possible answers are a promise, so whatever the label says, it is a term. */
const PROMISE = /^(?:yes )?(?:i )?(?:have read|have reviewed|will read|agree|accept|acknowledged?|consent|confirm(?:ed)?|understand|certify|attest)\b/;
export function onlyPromises(options: string[] | null | undefined, label?: string | null): boolean {
  const texts = (options ?? []).map(plain).filter((o) => o && !/^(?:please )?select\b/.test(o));
  if (!texts.length || isOfficeDays(plain(cleanQuestionText(label)))) return false;
  // "I do not consent" is the same promise the other way round.
  return texts.every((o) => PROMISE.test(o.replace(/^i (?:do not|dont) /, 'i ')));
}

export function userOnlyKind(label: string | null | undefined, key?: string | null): UserOnlyKind | null {
  const texts = [plain(cleanQuestionText(label)), plain((key ?? '').replace(/([a-z])([A-Z])/g, '$1 $2'))].filter(Boolean);
  for (const [kind, re] of RULES) if (texts.some((t) => re.test(t) && !(kind === 'terms' && isOfficeDays(t)) && !(kind === 'work_eligibility' && isLegalNameHint(t)))) return kind;
  return null;
}

export const isUserOnly = (label: string | null | undefined, key?: string | null): boolean => userOnlyKind(label, key) !== null;
