/**
 * Filling questions only the user may answer (work permit, legal, personal, privacy notices) from the answers the user
 * wrote for exactly this purpose. Pure, no I/O, and no AI: these answers never reach a model.
 *
 * Every rule returns null when the question is not plainly the one the user answered. A wrong answer here is worse than
 * asking, so doubt always means asking.
 */
import { matchOption } from '../../common/form-rules/option-match';
import { cleanQuestionText } from '../../common/form-rules/question-text';
import { onlyPromises, userOnlyKind, type UserOnlyKind } from '../../common/form-rules/user-only';
import { countriesIn } from '../matching/places';
import { NO_RE, YES_RE, questionIdentity, yesNo } from '../profile/answer-resolver';
import type { ResolverField } from '../profile/answer-resolver';

export const FACT_KEYS = ['over18', 'restrictedCountry', 'boundByAgreement', 'publicOfficial', 'recording'] as const;
export type FactKey = (typeof FACT_KEYS)[number];

export const TRAIT_KEYS = ['gender', 'race', 'hispanic', 'veteran', 'disability', 'orientation', 'transgender', 'pronouns'] as const;
export type TraitKey = (typeof TRAIT_KEYS)[number];

/** "I would rather not say", in whatever words the form has for it. */
export const DECLINE = 'decline';

export interface WorkRight {
  authorized: boolean;
  sponsorship: boolean;
}

export interface ExactAnswer {
  question: string;
  /** Work permit questions mean something else in each country, so the answer is kept with the job's country. */
  country: string | null;
  answer: string;
}

export interface SavedPersonal {
  /** Country name (as in matching/places) -> the user's answer. */
  work?: Record<string, WorkRight>;
  /** The user's answer for every country that is not in `work`. */
  elsewhere?: WorkRight | null;
  facts?: Partial<Record<FactKey, boolean>>;
  traits?: Partial<Record<TraitKey, string>>;
  exact?: ExactAnswer[];
}

/** What the user allowed. Everything is off until they turn it on. */
export interface PersonalUse {
  eligibility: boolean;
  legal: boolean;
  traits: boolean;
  privacyNotices: boolean;
  /** Tick the box that lets an employer keep the answers to its gender and race survey. */
  surveyConsent: boolean;
}

export const NO_USE: PersonalUse = { eligibility: false, legal: false, traits: false, privacyNotices: false, surveyConsent: false };

export interface PersonalContext {
  saved: SavedPersonal;
  use: PersonalUse;
  jobLocation?: string | null;
  homeCountry?: string | null;
}

export interface PersonalField extends ResolverField {
  /** Help text shown with the question. */
  description?: string;
  signature?: boolean;
}

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const textOf = (f: PersonalField) => plain(cleanQuestionText(f.label));

/** Options that name citizenship or residence permits make the question about work rights, whatever its label says. */
const STATUS_OPTION = /\bcitizen\b|\bgreen card\b|\bpermanent resident\b|\brefugee\b|\basylee\b/;

export function personalKind(f: PersonalField): UserOnlyKind | null {
  if (f.signature) return 'signature';
  const kind = userOnlyKind(f.label, f.key);
  if (kind) return kind;
  if (onlyPromises(f.options, f.label)) return 'terms';
  return (f.options ?? []).filter((o) => STATUS_OPTION.test(plain(o))).length >= 2 ? 'work_eligibility' : null;
}

// ------------------------------------------------------------------ work permit and sponsorship

const AUTHORIZED = /\bauthori[sz](?:ed|ation)\b.*\bwork\b|\bwork\b.*\bauthori[sz]ation\b|\b(?:eligible|entitled|permitted|allowed|legally able) to (?:legally )?work\b|\b(?:legal )?right to (?:legally )?work\b|\blegally work\b/;
const NEEDS_SPONSOR = /\b(?:requires?|need|needing|requiring|request)\b.*\bsponsor\w*|\bsponsor\w* (?:be )?(?:required|needed)\b/;
const WITHOUT_SPONSOR = /\bwithout\b.*\b(?:sponsor\w*|visa|restrictions?)\b/;
/** Asks for more than yes or no, or about someone's papers. */
const DETAILS = /^if\b|\bif (?:so|yes|you)\b|\b(?:what|which) (?:type|kind|visa|is your)\b|\bexpir\w+|\bplease (?:explain|describe|specify|list)\b|\bnationality\b|\bcitizen\w*|\bpassport\b|\bimmigration status\b|\bpermanent residen\w+/;
const HOME = /\b(?:your|the) current (?:location|country)\b|\bcurrently (?:live|reside|based|located|living|residing)\b|\bcountry (?:of residence|where you (?:live|reside)|you (?:live|reside))\b/;
const LISTS_COUNTRIES = /\b(?:what|which) countr(?:y|ies)\b.*\b(?:right|authori[sz]\w+|eligible|permitted) (?:\w+ )?(?:to work|work)\b/;
const REGION = /\b(?:eu|e u|eea|european|europe|emea|schengen|gcc|apac|latam|region)\b/;

function questionCountry(f: PersonalField, text: string, ctx: PersonalContext): string | null {
  const named = countriesIn(cleanQuestionText(f.label));
  if (named.size) return named.size === 1 ? [...named][0] : null;
  // A region, or a place we do not know, is not the job's country.
  if (REGION.test(text) || /\b(?:work|working|sponsorship|visa|status) in (?:the )?[A-Z]/.test(f.label)) return null;
  const place = HOME.test(text) ? ctx.homeCountry : ctx.jobLocation;
  const found = countriesIn(place ?? '');
  return found.size === 1 ? [...found][0] : null;
}

export const workRight = (saved: SavedPersonal, country: string | null): WorkRight | null =>
  country ? saved.work?.[country] ?? saved.elsewhere ?? null : null;

function workAnswer(f: PersonalField, text: string, ctx: PersonalContext): string | null {
  if (LISTS_COUNTRIES.test(text) && (f.fieldType === 'text' || f.fieldType === 'textarea')) {
    const free = Object.entries(ctx.saved.work ?? {}).filter(([, w]) => w.authorized && !w.sponsorship).map(([c]) => c);
    return free.length ? free.map((c) => c.replace(/\b\w/g, (l) => l.toUpperCase())).join(', ') : null;
  }
  if (DETAILS.test(text) || /\bnot (?:authori[sz]ed|eligible|require|need)\b/.test(text)) return null;
  const right = workRight(ctx.saved, questionCountry(f, text, ctx));
  if (!right) return null;
  const needs = NEEDS_SPONSOR.test(text);
  if (WITHOUT_SPONSOR.test(text)) return needs || !AUTHORIZED.test(text) ? null : yesNo(right.authorized && !right.sponsorship, f);
  if (needs) {
    // "Are you authorized to work here, and do you need sponsorship?" has no single answer.
    if (/\b(?:are|do) you\b.*\b(?:authori[sz]ed|eligible|right)\b.*\b(?:and|or)\b.*\b(?:do|will|would) you\b/.test(text)) return null;
    return yesNo(right.sponsorship, f);
  }
  if (/\bsponsor\w*/.test(text)) return null;
  return AUTHORIZED.test(text) ? yesNo(right.authorized, f) : null;
}

// ------------------------------------------------------------------ legal facts

const LISTED = /\b(?:cuba|iran|north korea|syria|russia|belarus|crimea|donetsk|luhansk)\b/g;

function factFor(text: string): FactKey | null {
  if (/\bat least 18\b|\bover (?:the age of )?18\b|\b(?:18|eighteen) years (?:of age|or older|old)\b|\b18 or (?:older|over|above)\b/.test(text)) return 'over18';
  if ((text.match(LISTED) ?? []).length >= 2) return 'restrictedCountry';
  if (/\bnon ?compete\b|\bnon ?solicit\w*|\brestrictive covenant\w*|\bpost employment restriction\w*|\bemployment agreements?\b/.test(text)) return 'boundByAgreement';
  if (/\b(?:government|public) official\b|\bpolitically exposed\b/.test(text)) return 'publicOfficial';
  if (/\b(?:record\w*|notetaker\w*|transcri\w+|brighthire|metaview)\b/.test(text)) return 'recording';
  return null;
}

/** The saved question is wider than any form's, so only a "No" to it settles the form's question as well. */
const WIDE: FactKey[] = ['restrictedCountry', 'boundByAgreement', 'publicOfficial'];

function factAnswer(f: PersonalField, text: string, saved: SavedPersonal): string | null {
  const key = factFor(text);
  const value = key ? saved.facts?.[key] : undefined;
  if (!key || value === undefined || (value && WIDE.includes(key))) return null;
  if (/\bnot\b|\bnone\b|^if\b|\bif (?:so|yes)\b|\bunder 18\b|\bplease (?:explain|describe|specify|list)\b/.test(text)) return null;
  if (f.fieldType !== 'select' && f.fieldType !== 'radio') return null;
  return yesNo(value, f);
}

// ------------------------------------------------------------------ personal traits

const TRAITS: [TraitKey, RegExp][] = [
  ['transgender', /\btransgender\b/],
  ['orientation', /\bsexual orientation\b|\blgbt\w*/],
  ['pronouns', /\bpronouns?\b/],
  ['veteran', /\bveteran\b|\bmilitary (?:status|service)\b/],
  ['disability', /\bdisabilit\w+|\bdisabled\b/],
  ['race', /\brace\b|\bracial\b|\bethnic\w*/],
  ['hispanic', /\bhispanic\b|\blatin[oax]\b/],
  ['gender', /\bgender\b|\bsex\b/],
];

const DECLINES = /\bprefer not\b|\bdecline\b|\brather not\b|\b(?:do not|dont) (?:wish|want) to\b|\bchoose not\b|\bnot to (?:say|answer|disclose|specify|self identify)\b|\bprefiro nao\b|\bprefiro não\b/;

const TRAIT_OPTIONS: Partial<Record<TraitKey, Record<string, RegExp[]>>> = {
  gender: {
    man: [/^(?:cis(?:gender)? )?(?:man|male)$/, /^(?:man|male)\b(?!.*\b(?:trans|female|woman)\b)/, /^(?:homem|masculino)\b/],
    woman: [/^(?:cis(?:gender)? )?(?:woman|female)$/, /^(?:woman|female)\b(?!.*\btrans\b)/, /^(?:mulher|feminino)\b/],
    nonbinary: [/^non ?binary\b/, /\bnon binary\b/],
  },
  race: {
    asian: [/^asian\b(?!.*\b(?:south|east|southeast)\b)/],
    'south asian': [/\bsouth asian\b|\bindian subcontinent\b|\basian indian\b/, /^asian\b(?!.*\b(?:east|southeast)\b)/],
    'east asian': [/\beast asian\b(?!.*\bsouth ?east\b)/, /^asian\b(?!.*\bsouth\b)/],
    black: [/^black\b/],
    white: [/^white\b/],
    hispanic: [/^hispanic\b|^latin[oax]\b/],
    'middle eastern': [/^middle eastern\b/],
    'two or more': [/\btwo or more\b|^multi ?racial\b|^mixed\b/],
  },
  veteran: { no: [/\bnot (?:a |an )?(?:protected )?veteran\b/, /^no\b/] },
  disability: { no: [/^no\b/], yes: [/^yes\b/] },
  hispanic: { no: [/^no\b/, /\bnot hispanic\b/], yes: [/^yes\b/, /^hispanic\b/] },
  transgender: { no: [/^no\b/], yes: [/^yes\b/] },
};

export const TRAIT_VALUES: Record<TraitKey, string[] | null> = {
  gender: ['man', 'woman', 'nonbinary'],
  race: Object.keys(TRAIT_OPTIONS.race!),
  hispanic: ['yes', 'no'],
  veteran: ['no'],
  disability: ['yes', 'no'],
  transgender: ['yes', 'no'],
  orientation: null, // the user's own words
  pronouns: null,
};

const one = (options: string[], re: RegExp): string | null => {
  const hits = options.filter((o) => re.test(plain(o)));
  return hits.length === 1 ? hits[0] : null;
};

function traitAnswer(f: PersonalField, text: string, saved: SavedPersonal): string | null {
  const hits = TRAITS.filter(([, re]) => re.test(text)).map(([k]) => k);
  // "Race/ethnicity (Hispanic or Latino...)" is about race; any other mix is two questions in one.
  const key = hits.length === 1 ? hits[0] : hits.length === 2 && hits.includes('race') && hits.includes('hispanic') ? 'race' : null;
  const value = key ? saved.traits?.[key] : undefined;
  if (!key || !value) return null;
  const options = f.options ?? [];
  if (!options.length) {
    if (f.fieldType !== 'text' && f.fieldType !== 'textarea') return null;
    return value === DECLINE ? 'Prefer not to say' : TRAIT_VALUES[key] ? null : value;
  }
  const declining = options.filter((o) => DECLINES.test(plain(o)));
  if (value === DECLINE) return declining.length === 1 ? declining[0] : null;
  const rest = options.filter((o) => !declining.includes(o));
  const rules = TRAIT_OPTIONS[key]?.[value];
  if (!rules) return matchOption(value, rest) ?? (/^straight$/i.test(value) ? one(rest, /\bheterosexual\b/) : null);
  for (const re of rules) {
    const found = rest.filter((o) => re.test(plain(o)));
    if (found.length) return found.length === 1 ? found[0] : null;
  }
  return null;
}

// ------------------------------------------------------------------ privacy notices

const PRIVACY = /\bprivacy\b|\bgdpr\b|\bdata protection\b|\bpersonal (?:data|information)\b|개인정보/;
/** The box under a survey the user's own answers go into: "I consent to X collecting, storing, and processing my responses". */
const SURVEY_CONSENT = /\bconsent to\b.*\bcollecting storing and processing my responses to the demographic data surveys?\b/;
/** Anything that binds the user to more than having seen how their data is used. */
const MORE_THAN_PRIVACY = /\barbitrat\w+|\bterms (?:of|and)\b|\bagreement\b|\bnon disclosure\b|\bnda\b|\bconfidential\w*|\bcertify\b|\battest\w*|\bai (?:policy|usage)\b|\bwaive\w*|\bmarketing\b|\bnewsletter\b|\b(?:future|other) (?:job )?(?:openings|opportunities|roles|positions)\b|\btalent (?:pool|community|network)\b|\bretain\b|\bbackground check\b|\bsms\b|\btext messages?\b/;
const AGREES = /^(?:yes|(?:i )?(?:have read|agree|accept|acknowledged?|consent|confirm(?:ed)?|understand))\b/;

const isPrivacyNotice = (f: PersonalField, text: string) =>
  PRIVACY.test(text) && !MORE_THAN_PRIVACY.test(`${text} ${plain((f.options ?? []).join(' '))} ${plain(f.description ?? '')}`);

const isSurveyConsent = (text: string) => SURVEY_CONSENT.test(text) && !MORE_THAN_PRIVACY.test(text);

function privacyAnswer(f: PersonalField, text: string): string | null {
  if (!isPrivacyNotice(f, text)) return null;
  if (f.fieldType === 'checkbox') return 'true';
  const agree = (f.options ?? []).filter((o) => AGREES.test(plain(o)) && !/\bnot\b/.test(plain(o)));
  return agree.length === 1 ? agree[0] : null;
}

// ------------------------------------------------------------------ entry points

/** The question's identity, with the country for work permit questions. */
export function personalIdentity(f: PersonalField, ctx: Pick<PersonalContext, 'jobLocation' | 'homeCountry'>): { question: string; country: string | null } {
  const text = textOf(f);
  const country = personalKind(f) === 'work_eligibility' ? questionCountry(f, text, { saved: {}, use: NO_USE, ...ctx }) ?? (ctx.jobLocation?.trim() || null) : null;
  return { question: questionIdentity(f.label, f.key), country };
}

function exactAnswer(f: PersonalField, ctx: PersonalContext): string | null {
  const id = personalIdentity(f, ctx);
  const hit = ctx.saved.exact?.find((e) => questionIdentity(e.question, null) === id.question && e.country === id.country);
  if (!hit) return null;
  if (f.options?.length) return matchOption(hit.answer, f.options);
  if (f.fieldType === 'checkbox') return YES_RE.test(hit.answer) ? 'true' : NO_RE.test(hit.answer) ? 'false' : null;
  return hit.answer;
}

/** May the app use a saved answer for this question, and so also ask for one? */
export function mayUse(f: PersonalField, use: PersonalUse): boolean {
  const kind = personalKind(f);
  if (kind === 'work_eligibility') return use.eligibility;
  if (kind === 'legal') return use.legal;
  if (kind === 'demographic') return use.traits;
  // A recorded interview is a yes or no of the user's own. Every other promise is made on the employer's page.
  return kind === 'terms' && use.legal && factFor(textOf(f)) === 'recording' && !onlyPromises(f.options, f.label);
}

/** The user's saved answer to this question, or null when they have to answer it themselves. */
export function answerPersonal(f: PersonalField, ctx: PersonalContext): string | null {
  const kind = personalKind(f);
  if (!kind || kind === 'signature' || f.fieldType === 'file') return null;
  const text = textOf(f);
  if (kind === 'terms' && isSurveyConsent(text)) return ctx.use.surveyConsent && f.fieldType === 'checkbox' ? 'true' : null;
  if (kind === 'terms' && ctx.use.privacyNotices) {
    const agreed = privacyAnswer(f, text);
    if (agreed) return agreed;
  }
  if (!mayUse(f, ctx.use)) return null;
  const own = exactAnswer(f, ctx);
  if (own) return own;
  // The list of sanctioned countries is asked as citizenship, residence or location; one saved answer covers all three.
  if (factFor(text) === 'restrictedCountry') return ctx.use.legal ? factAnswer(f, text, ctx.saved) : null;
  if (kind === 'work_eligibility') return workAnswer(f, text, ctx);
  if (kind === 'demographic') return traitAnswer(f, text, ctx.saved);
  return factAnswer(f, text, ctx.saved);
}

/**
 * From its label alone: can this question be settled in the app (from a saved answer or by asking there) rather than on
 * the employer's page? Used to send waiting applications back once the user has saved their answers.
 */
export function canSettle(label: string, use: PersonalUse): boolean {
  const f: PersonalField = { key: '', label, fieldType: 'select', required: true };
  if (mayUse(f, use)) return true;
  if (personalKind(f) !== 'terms') return false;
  return isSurveyConsent(textOf(f)) ? use.surveyConsent : use.privacyNotices && isPrivacyNotice(f, textOf(f));
}
