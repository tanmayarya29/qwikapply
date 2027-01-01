/**
 * Filling questions only the user may answer (work permit, legal, personal, privacy notices) from the answers the user
 * wrote for exactly this purpose. Pure, no I/O, and no AI: these answers never reach a model.
 *
 * Every rule returns null when the question is not plainly the one the user answered. A wrong answer here is worse than
 * asking, so doubt always means asking.
 */
import { canAskTerms, mayBeTerms, termsAnswer, termsId, type TermsAnswer } from './terms';
import { decideTerms, type TermsDecision } from './hands-free';
import { asksToText, declineTexts } from '../../common/form-rules/text-messages';
import { matchChoices } from '../../common/form-rules/multi-choice';
import { matchOption } from '../../common/form-rules/option-match';
import { cleanQuestionText } from '../../common/form-rules/question-text';
import { onlyPromises, userOnlyKind, type UserOnlyKind } from '../../common/form-rules/user-only';
import { WORLDWIDE } from '../../common/remote-reach';
import { countriesIn } from '../matching/places';
import { NO_RE, YES_RE, isChoiceOrButtons, questionIdentity, yesNo } from '../profile/answer-resolver';
import type { ResolverField } from '../profile/answer-resolver';
import { saidRecording, standingAnswer, standingKey, type StandingKey } from './standing';
import { agreementAnswer, agreementKind, mayAgree, type AgreementKey } from './agreements';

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
  /** Said once for every employer; the recording one is kept with the facts. */
  standing?: Partial<Record<Exclude<StandingKey, 'recording'>, boolean>>;
  /** What the user said to single employers' terms, each for that exact text. */
  terms?: TermsAnswer[];
}

/** What the user allowed. Everything is off until they turn it on. */
export interface PersonalUse extends Record<AgreementKey, boolean> {
  eligibility: boolean;
  legal: boolean;
  traits: boolean;
  privacyNotices: boolean;
  /** Tick the box that lets an employer keep the answers to its gender and race survey. */
  surveyConsent: boolean;
  /** Ask the user about an employer's terms in the Inbox, and pass on exactly what they said. */
  askTerms: boolean;
  /** Agree, sign and answer without asking first, and skip a job whose terms would bind the user or be untrue. */
  handsFree: boolean;
}

export const NO_USE: PersonalUse = { eligibility: false, legal: false, traits: false, privacyNotices: false, surveyConsent: false, jobContact: false, noAiInterviews: false, truthful: false, askTerms: false, handsFree: false };

/** The one switch covers every smaller permission about terms. What the user wrote about themselves keeps its own. */
export const inEffect = (use: PersonalUse): PersonalUse =>
  use.handsFree ? { ...use, privacyNotices: true, surveyConsent: true, jobContact: true, noAiInterviews: true, truthful: true, askTerms: true } : use;

export interface PersonalContext {
  saved: SavedPersonal;
  use: PersonalUse;
  jobLocation?: string | null;
  /** Where the job sync placed the job, for locations such as "Chicago" that name no country. */
  jobCountries?: string[];
  homeCountry?: string | null;
  /** The employer whose form it is. */
  company?: string | null;
  /** The name typed where a form wants a signature. */
  signAs?: string | null;
}

export interface PersonalField extends ResolverField {
  /** Help text shown with the question. */
  description?: string;
  signature?: boolean;
  /** All of the help text, where `description` is cut. */
  fullText?: string;
  /** Its help text links to a document. */
  linked?: boolean;
}

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/\bspon(?:s?or|ser|sour)(?=\w*\b)/g, 'sponsor').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const textOf = (f: PersonalField) => plain(cleanQuestionText(f.label));

/** Options that name citizenship or residence permits make the question about work rights, whatever its label says. */
const STATUS_OPTION = /\bcitizen\b|\bgreen card\b|\bpermanent resident\b|\brefugee\b|\basylee\b/;

export function personalKind(f: PersonalField): UserOnlyKind | null {
  if (f.signature) return 'signature';
  const kind = userOnlyKind(f.label, f.key);
  if (kind) return kind;
  if (onlyPromises(f.options, f.label) || agreementKind(f)) return 'terms';
  return (f.options ?? []).filter((o) => STATUS_OPTION.test(plain(o))).length >= 2 ? 'work_eligibility' : null;
}

// ------------------------------------------------------------------ work permit and sponsorship

const AUTHORIZED = /\bauthori[sz](?:ed|ation)\b.*\bwork\b|\bwork\b.*\bauthori[sz]ation\b|\b(?:eligible|entitled|permitted|allowed|legally able) to (?:legally )?work\b|\b(?:legal )?right to (?:legally )?work\b|\blegally work\b/;
const NEEDS_SPONSOR = /\b(?:requires?|need|needing|requiring|request)\b.*\bsponsor\w*|\bsponsor\w* (?:be )?(?:required|needed)\b/;
/** "Do you require a visa or work permit?" is about needing one: the opposite of "are you allowed to work?". */
const NEEDS_PERMIT = /\b(?:requires?|need)\b.*\b(?:visas?|(?:work|employment) permits?|right to work|work authori[sz]ation)\b/;
/** Words that turn "right to work" into another question than whether the user has it. */
const NOT_PLAIN = /\b(?:requir\w+|need\w*|obtain\w*|extend\w*|restrict\w*|limit\w*|assist\w*|support|without|unable|lack\w*|appl(?:y|ied) for)\b/;
const WITHOUT_SPONSOR = /\bwithout\b.*\b(?:sponsor\w*|visa|restrictions?|(?:company|employer) support)\b/;
/** Asks for more than yes or no, or about someone's papers. */
const DETAILS = /^if\b(?! (?:hired|you are hired|offered)\b)|\bif (?:so|yes|you)\b|\b(?:what|which) (?:type|kind|visa|is your)\b|\bexpir\w+|\bplease (?:explain|describe|specify|list)\b|\bnationality\b|\bcitizen\w*|\bpassport\b|\bimmigration status\b|\bpermanent residen\w+/;
const DETAILS_ONLY = /^if\b(?! (?:hired|you are hired|offered)\b)/;
const HOME = /\b(?:your|the) current (?:location|country)\b|\bcurrently (?:live|reside|based|located|living|residing)\b|\bcountry (?:of residence|where you (?:live|reside)|you (?:live|reside))\b/;
const LISTS_COUNTRIES = /\b(?:what|which) countr(?:y|ies)\b.*\b(?:right|authori[sz]\w+|eligible|permitted) (?:\w+ )?(?:to work|work)\b/;
const REGION = /\b(?:eu|e u|eea|european|europe|emea|schengen|gcc|apac|latam|region)\b/;

const NAMES_PLACE = /\b(?:work|working|sponsorship|visa|status) in (?:the )?[A-Z]/;

function questionCountry(f: PersonalField, text: string, ctx: PersonalContext): string | null {
  const named = countriesIn(cleanQuestionText(f.label));
  if (named.size) return named.size === 1 ? [...named][0] : null;
  // A region, or a place we do not know, is not the job's country.
  if (REGION.test(text) || NAMES_PLACE.test(f.label)) return null;
  const home = HOME.test(text);
  const found = countriesIn((home ? ctx.homeCountry : ctx.jobLocation) ?? '');
  if (!found.size && !home && ctx.jobCountries?.length === 1) {
    if (ctx.jobCountries[0] !== WORLDWIDE) return ctx.jobCountries[0];
    // Open to the whole world: the user would work from where they live.
    const own = countriesIn(ctx.homeCountry ?? '');
    return own.size === 1 ? [...own][0] : null;
  }
  return found.size === 1 ? [...found][0] : null;
}

export const workRight = (saved: SavedPersonal, country: string | null): WorkRight | null =>
  country ? saved.work?.[country] ?? saved.elsewhere ?? null : null;

/**
 * The user's right to work where the job is. A job in several countries counts when the answer is the same in all of
 * them, and only when the question names no place of its own.
 */
function rightHere(f: PersonalField, text: string, ctx: PersonalContext): WorkRight | null {
  const country = questionCountry(f, text, ctx);
  if (country) return workRight(ctx.saved, country);
  if (HOME.test(text) || countriesIn(cleanQuestionText(f.label)).size || REGION.test(text) || NAMES_PLACE.test(f.label)) return null;
  const named = [...countriesIn(ctx.jobLocation ?? '')];
  const places = named.length ? named : ctx.jobCountries ?? [];
  if (places.length < 2 || places.includes(WORLDWIDE)) return null;
  const rights = places.map((c) => workRight(ctx.saved, c));
  const [first] = rights;
  return first && rights.every((r) => r?.authorized === first.authorized && r.sponsorship === first.sponsorship) ? first : null;
}

/** The passport the user holds asks the same thing whatever job it is for. */
const CITIZENSHIP = /^(?:(?:what|which) (?:is|are) )?(?:your )?(?:(?:country|countries) of )?(?:passport|citizenship|nationality)(?: country)?$/;

/** The one country the user said they are a citizen of. */
function citizenOf(saved: SavedPersonal): string | null {
  const said = new Set((saved.exact ?? []).filter((e) => CITIZENSHIP.test(plain(e.question))).flatMap((e) => [...countriesIn(e.answer)]));
  return said.size === 1 ? [...said][0] : null;
}

/** India gives its overseas card only to people with another country's passport, so an Indian citizen never holds one. */
const OCI = /^(?:are|do) you\b.*\b(?:overseas citizen(?:ship)? of india|oci)\b/;
function overseasCitizen(f: PersonalField, text: string, saved: SavedPersonal): string | null {
  return OCI.test(text) && !/\bnot\b|\bif\b|\b(?:indian|either)\b/.test(text) && citizenOf(saved) === 'india' ? yesNo(false, f) : null;
}

const US_PERSON = /\bu ?s person\b/;

/** Citizens, permanent residents and refugees of the US need no sponsor there, so someone who does is no "U.S. person". */
function usPerson(f: PersonalField, saved: SavedPersonal): string | null {
  if (!workRight(saved, 'united states')?.sponsorship) return null;
  const options = f.options ?? [];
  const other = options.filter((o) => /^none of the above\b.*\bcitizen of a different country$/.test(plain(o)));
  if (other.length === 1 && options.some((o) => /^i am a u ?s person$/.test(plain(o)))) return saved.facts?.restrictedCountry === false ? other[0] : null;
  return /^are you a u ?s person\b/.test(textOf(f)) ? yesNo(false, f) : null;
}

const OPTION_SPONSOR = /\b(?:requir\w+|need)\b.*\bsponsor\w*|\bsponsor\w* required\b/;
/** "I do not need any visa sponsorship", "will not now or in the future require a sponsor", "no need for sponsorship". */
const OPTION_NO_SPONSOR = new RegExp([
  '\\b(?:not|dont|wont|never)(?: (?:now|currently|presently|ever|or|and|will|not|in|the|future))* (?:requir\\w+|need)(?: (?!but\\b|and\\b)\\w+){0,5} sponsor\\w*',
  '\\bno(?: (?:need|requirement) (?:for|of))?(?: (?:any|a|visa|employer|employment|immigration|company|work))* sponsor\\w*',
  '\\bwithout(?: \\w+){0,3} sponsor\\w*',
].join('|'));
/** "I am not eligible to work without sponsorship" says the opposite of "without sponsorship". */
const OPTION_ONLY_SPONSORED = /\b(?:not|cannot|cant|unable)(?: (?!and\b|but\b)\w+){0,5} without(?: \w+){0,3} sponsor\w*/;
const optionSaysFree = (t: string) => OPTION_NO_SPONSOR.test(t) && !OPTION_ONLY_SPONSORED.test(t);
/** Describes a permit the user would already hold, or a need that only comes later. */
const OPTION_HOLDS_PERMIT = /\b(?:valid|current|holder|hold|future|later|renewal|extend|extension)\b/;
const OPTION_FREE = /\b(?:authori[sz]ed|eligible|entitled|permitted) to work\b|\b(?:unlimited|unrestricted) right to work\b/;
/** Says why the user may work there, which their saved answer does not. */
const OPTION_REASON = /\bnot\b|\bsponsor\w*|\bvisas?\b|\bpermits?\b|\bcitizen\w*|\bnational\w*|\bresiden\w+/;

/** Forms that offer sentences instead of yes and no: "I am authorized to work here", "I will require sponsorship". */
function workOption(f: PersonalField, text: string, right: WorkRight): string | null {
  const options = (f.options ?? []).map((o) => ({ o, t: plain(o.replace(/\([^)]*\)/g, ' ')) }));
  if (options.length < 2 || right.authorized === right.sponsorship) return null;
  // "Yes", "Yes, but I will need sponsorship later", "No": a plain yes is the free one.
  if (right.authorized && AUTHORIZED.test(text) && !NEEDS_PERMIT.test(text) && !NEEDS_SPONSOR.test(text) && !NOT_PLAIN.test(text) && options.some(({ t }) => /^yes\b/.test(t) && OPTION_SPONSOR.test(t))) {
    return options.find(({ t }) => t === 'yes')?.o ?? null;
  }
  const hits = right.authorized
    ? options.filter(({ t }) => OPTION_FREE.test(t) && !OPTION_REASON.test(t))
    : options.filter(({ t }) => !optionSaysFree(t) && !OPTION_HOLDS_PERMIT.test(t)
      && (OPTION_SPONSOR.test(t) || (NEEDS_SPONSOR.test(text) && /^yes\b.*\bnow\b/.test(t))));
  return hits.length === 1 ? hits[0].o : null;
}

function workAnswer(f: PersonalField, text: string, ctx: PersonalContext): string | null {
  if (US_PERSON.test(text)) return usPerson(f, ctx.saved);
  const right = rightHere(f, text, ctx);
  const picked = workYesNo(f, text, ctx);
  if (picked && LISTS_COUNTRIES.test(text)) return picked;
  // "I can work for any US employer without sponsorship" is about the US, wherever the job is.
  if (picked && right && [...countriesIn(picked)].some((c) => workRight(ctx.saved, c)?.sponsorship !== right.sponsorship)) return null;
  if (picked && right && saysOf(picked) && saysOf(picked) !== truthOf(right)) {
    // "Are you authorized?" offering "No, I can work without sponsorship": the first word fits, the sentence is untrue.
    const same = (f.options ?? []).filter((o) => saysOf(o) === truthOf(right) && !OPTION_HOLDS_PERMIT.test(plain(o)));
    return same.length === 1 ? same[0] : null;
  }
  return picked ?? (right && !DETAILS_ONLY.test(text) ? byNationality(f, text, right, ctx) ?? workOption(f, text, right) : null);
}

/** "I am authorized to work in the country due to my nationality", for a job in the country of the user's passport. */
function byNationality(f: PersonalField, text: string, right: WorkRight, ctx: PersonalContext): string | null {
  const country = questionCountry(f, text, ctx);
  if (!country || !right.authorized || right.sponsorship || citizenOf(ctx.saved) !== country) return null;
  const hits = (f.options ?? []).filter((o) => OPTION_FREE.test(plain(o)) && /\b(?:nationality|citizenship|citizen)\b/.test(plain(o)) && !/\b(?:not|or|permit|visa)\b/.test(plain(o)));
  return hits.length === 1 ? hits[0] : null;
}

/** What an option states about sponsorship in words, whatever "Yes" or "No" it starts with. */
function saysOf(option: string): 'free' | 'sponsored' | null {
  const t = plain(option).replace(/^(?:yes|no) /, '');
  if (OPTION_ONLY_SPONSORED.test(t)) return 'sponsored';
  return optionSaysFree(t) ? 'free' : OPTION_SPONSOR.test(t) ? 'sponsored' : null;
}
const truthOf = (right: WorkRight) => (right.sponsorship ? 'sponsored' : 'free');

/**
 * A work permit answer given on a form that says the opposite of what the user saved about that country, such as "I will
 * need to be sponsored" for a job at home. One of the two is a slip, and it can cost the application.
 */
export function clashesWithSaved(f: PersonalField, answer: string, ctx: PersonalContext): boolean {
  if (personalKind(f) !== 'work_eligibility') return false;
  const text = textOf(f);
  const right = workRight(ctx.saved, questionCountry(f, text, ctx));
  if (!right || right.authorized === right.sponsorship) return false;
  const rule = workAnswer(f, text, ctx);
  if (rule && ((YES_RE.test(rule) && NO_RE.test(answer)) || (NO_RE.test(rule) && YES_RE.test(answer)))) return true;
  const says = saysOf(answer);
  return !!says && says !== truthOf(right) && !/\b(?:future|later)\b/.test(plain(answer));
}

function workYesNo(f: PersonalField, text: string, ctx: PersonalContext): string | null {
  if (LISTS_COUNTRIES.test(text) && (f.fieldType === 'text' || f.fieldType === 'textarea')) {
    const free = Object.entries(ctx.saved.work ?? {}).filter(([, w]) => w.authorized && !w.sponsorship).map(([c]) => c);
    return free.length ? free.map((c) => c.replace(/\b\w/g, (l) => l.toUpperCase())).join(', ') : null;
  }
  // "(e.g. you are a citizen, you have a visa)" only explains the question.
  const asked = plain(cleanQuestionText(f.label).replace(/\(\s*(?:e\.?g\.?|i\.?e\.?|for example)\b[^)]*\)/gi, ' '));
  if (DETAILS.test(asked) || /\bnot (?:authori[sz]ed|eligible|require|need)\b/.test(text)) return null;
  const right = rightHere(f, text, ctx);
  if (!right) return null;
  const needs = NEEDS_SPONSOR.test(text);
  if (WITHOUT_SPONSOR.test(text)) return needs || !AUTHORIZED.test(text) ? null : yesNo(right.authorized && !right.sponsorship, f);
  if (needs) {
    // "Are you authorized to work here, and do you need sponsorship?" has no single answer.
    if (/\b(?:are|do) you\b.*\b(?:authori[sz]ed|eligible|right)\b.*\b(?:and|or)\b.*\b(?:do|will|would) you\b/.test(text)) return null;
    return yesNo(right.sponsorship, f);
  }
  if (/\bsponsor\w*/.test(text)) return null;
  if (NEEDS_PERMIT.test(asked)) return right.authorized === right.sponsorship ? null : yesNo(right.sponsorship, f);
  // "Please share your right to work" with an empty box wants a sentence, not a yes.
  if (!f.options?.length && f.fieldType !== 'checkbox' && !/^(?:are|do|does|will|would|is|can|have)\b/.test(asked)) return null;
  // Allowed to work in every other country and yet in need of a sponsor there: one of the two is a slip, so ask.
  if (right === ctx.saved.elsewhere && right.authorized && right.sponsorship) return null;
  return AUTHORIZED.test(asked) && !NOT_PLAIN.test(asked) ? yesNo(right.authorized, f) : null;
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

/**
 * "Do any of these apply to you?" where every choice is about a sanctioned country, and the follow-up for those who
 * ticked one. A user who said no to all of them ticks "None of the above".
 */
function sanctionsList(f: PersonalField, saved: SavedPersonal): string | null {
  if (saved.facts?.restrictedCountry !== false) return null;
  const options = (f.options ?? []).map((o) => ({ o, t: plain(o) }));
  const about = (t: string) => (t.match(LISTED) ?? []).length > 0;
  if (/^if you selected\b.*\bother than none of the above\b/.test(textOf(f))) {
    const skip = options.filter(({ t }) => /^(?:not applicable|n a)\b.*\bselected none of the above\b/.test(t));
    return skip.length === 1 && options.some(({ t }) => about(t)) ? skip[0].o : null;
  }
  const none = options.filter(({ t }) => /^none of (?:the (?:above|below)|these)$/.test(t));
  const rest = options.filter((x) => !none.includes(x));
  return none.length === 1 && rest.length > 0 && rest.every(({ t }) => about(t)) ? none[0].o : null;
}

function factAnswer(f: PersonalField, text: string, saved: SavedPersonal): string | null {
  const key = factFor(text);
  const value = key ? saved.facts?.[key] : undefined;
  if (!key || value === undefined || (value && WIDE.includes(key))) return null;
  if (/\bnot\b|\bnone\b|^if\b|\bif (?:so|yes)\b|\bunder 18\b|\bplease (?:explain|describe|specify|list)\b/.test(text)) return null;
  if (isChoiceOrButtons(f)) return yesNo(value, f);
  if (f.fieldType === 'checkbox' && key === 'over18' && value === true) return 'true';
  return null;
}

// ------------------------------------------------------------------ personal traits

const TRAITS: [TraitKey, RegExp][] = [
  ['transgender', /\btransgender\b/],
  ['orientation', /\bsexual orientation\b|\blgbt\w*/],
  ['pronouns', /\bpronouns?\b/],
  ['veteran', /\bveteran\b|\bmilitary (?:status|service)\b/],
  ['disability', /\bdisabilit\w+|\bdisabled\b/],
  ['race', /\braces?\b|\bracial\b|\bethnic\w*/],
  ['hispanic', /\bhispanic\b|\blatin[oax]\b/],
  ['gender', /\bgender\b|\bsex\b/],
];

const DECLINES = /\bprefer not\b|\bdecline\b|\brather not\b|\b(?:do not|dont) (?:wish|want) to\b|\bchoose not\b|\bnot to (?:say|answer|disclose|specify|self identify)\b|\bprefiro nao\b|\bprefiro não\b/;

const TRAIT_OPTIONS: Partial<Record<TraitKey, Record<string, RegExp[]>>> = {
  gender: {
    man: [/^(?:man|male)$/, /^cis(?:gender)? (?:man|male)$/, /^(?:man|male)\b(?!.*\b(?:trans|female|woman)\b)/, /^(?:homem|masculino)\b/],
    woman: [/^(?:woman|female)$/, /^cis(?:gender)? (?:woman|female)$/, /^(?:woman|female)\b(?!.*\btrans\b)/, /^(?:mulher|feminino)\b/],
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
  veteran: { no: [/^(?:no )?i am not (?:a |an )?(?:protected )?veteran\b/, /\bnot (?:a |an )?(?:protected )?veteran\b/, /^no\b/] },
  disability: { no: [/^(?:no|não)\b/], yes: [/^(?:yes|sim)\b/] },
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

/** The one trait a question asks about, or null when it is about none or several. */
function traitFor(f: PersonalField, text: string): TraitKey | null {
  const hits = TRAITS.filter(([, re]) => re.test(text)).map(([k]) => k);
  // "What do you identify as?" says what it is about only through its choices.
  if (!hits.length && /\bidentify as\b/.test(text) && ['male', 'female'].every((g) => f.options?.some((o) => plain(o) === g))) hits.push('gender');
  // "Race/ethnicity (Hispanic or Latino...)" is about race; any other mix is two questions in one.
  const key = hits.length === 1 ? hits[0] : hits.length === 2 && hits.includes('race') && hits.includes('hispanic') ? 'race' : null;
  return key;
}

/** The trait an Inbox question asks about, so that every wording of it is asked once. */
export const traitKey = (f: PersonalField): TraitKey | null => (personalKind(f) === 'demographic' && !/^if\b/.test(textOf(f)) ? traitFor(f, textOf(f)) : null);

const STRAIGHT = /^(?:straight|heterosexual)$/i;

/** What a form's own choice says about the user, when it says exactly one thing we keep. */
export function learnTrait(f: PersonalField, answer: string): { key: TraitKey; value: string } | null {
  const key = traitKey(f);
  if (!key || answer.includes('\n') || (key === 'orientation' && /^(?:yes|no)\b/.test(plain(answer)))) return null; // "No" to LGBTQ+ names no orientation
  if (DECLINES.test(plain(answer))) return { key, value: DECLINE };
  const rules = TRAIT_OPTIONS[key];
  if (!rules) return { key, value: answer };
  // "Asian" alone is only that; the rules for its parts accept it as well.
  const values = Object.keys(rules).filter((v) => rules[v].some((re) => re.test(plain(answer))));
  const exact = values.filter((v) => rules[v][0].test(plain(answer)));
  const found = exact.length ? exact : values;
  return found.length === 1 ? { key, value: found[0] } : null;
}

/** "Are you a member of the LGBTQ+ community?" is a no only for someone who said both straight and not transgender. */
function lgbtq(f: PersonalField, text: string, saved: SavedPersonal): string | null {
  if (!/\blgbt\w*/.test(text) || !STRAIGHT.test(saved.traits?.orientation ?? '') || saved.traits?.transgender !== 'no') return null;
  return yesNo(false, f);
}

function traitAnswer(f: PersonalField, text: string, saved: SavedPersonal): string | null {
  const key = traitFor(f, text);
  const value = key ? saved.traits?.[key] : undefined;
  if (!key || !value) return null;
  const options = f.options ?? [];
  if (key === 'orientation' && value !== DECLINE && options.length && yesNo(true, f)) return lgbtq(f, text, saved);
  if (!options.length) {
    if (f.fieldType !== 'text' && f.fieldType !== 'textarea') return null;
    return value === DECLINE ? 'Prefer not to say' : TRAIT_VALUES[key] ? null : value;
  }
  // "If you selected two or more races above, which ones?" for someone who did not.
  if (key === 'race' && /^if you selected two or more\b/.test(text)) return value === 'two or more' || value === DECLINE ? null : one(options, /^(?:does not apply|not applicable|n a)$/);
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
const MORE_THAN_PRIVACY = /\barbitrat\w+|\bterms (?:of|and)\b|\bagreement\b|\bnon disclosure\b|\bnda\b|\bconfidential\w*|\bcertify\b|\battest\w*|\bai (?:policy|usage)\b|\bwaive\w*|\bmarketing\b|\bnewsletter\b|\b(?:future|other) (?:job )?(?:openings|opportunities|roles|positions)\b|\btalent (?:pool|community|network)\b|\bretain\b|\bbackground check\b|\bsms\b|\btext messages?\b|\breference checks?\b|\bsimilar positions\b|\bbackground verification\b|\bnotetaker\w*|\bnote taker\w*|\brecordings?\b|\btranscri\w+/;
/** Asks to pass the data on, or offers a refusal the user may prefer: a choice, not a notice. */
const A_CHOICE = /\bthird part(?:y|ies)\b|\baffiliate or subsidiary\b|\boptional\b|\bretained\b|\bopt (?:in|out)\b/;
/** "The terms of our privacy notice" are still only the notice. */
const NOTICE_TERMS = /\bterms (?:and conditions )?(?:of|in) (?:the |our )?(?:\w+ ){0,5}privacy (?:notice|policy|statement)\b/g;
const AGREES = /^(?:yes|ive read|aceito|(?:i )?(?:have read|agree|accept|acknowledged?|consent|confirm(?:ed)?|understand))\b/;

function isPrivacyNotice(f: PersonalField, text: string): boolean {
  const options = plain((f.options ?? []).join(' '));
  const description = plain(f.description ?? '');
  // "Please review the linked document" with the notice named in its only choice, or "Data transfer" with it in the help text.
  const about = PRIVACY.test(text)
    || (f.options?.length === 1 && onlyPromises(f.options) && (PRIVACY.test(options) || (/\bdata\b/.test(text) && PRIVACY.test(description))));
  return about && !A_CHOICE.test(`${text} ${options}`) && !MORE_THAN_PRIVACY.test(`${text} ${options} ${description}`.replace(NOTICE_TERMS, 'privacy notice'));
}

const isSurveyConsent = (text: string) => SURVEY_CONSENT.test(text) && !MORE_THAN_PRIVACY.test(text);

function privacyAnswer(f: PersonalField, text: string): string | null {
  if (!isPrivacyNotice(f, text)) return null;
  if (f.fieldType === 'checkbox') return 'true';
  const agree = (f.options ?? []).filter((o) => AGREES.test(plain(o)) && !/\bnot\b/.test(plain(o)));
  return agree.length === 1 ? agree[0] : null;
}

// ------------------------------------------------------------------ entry points

/** The question's identity, with the country for work permit questions. */
export function personalIdentity(f: PersonalField, ctx: Pick<PersonalContext, 'jobLocation' | 'jobCountries' | 'homeCountry'>): { question: string; country: string | null } {
  const text = textOf(f);
  const country = personalKind(f) === 'work_eligibility' && !CITIZENSHIP.test(text) ? questionCountry(f, text, { saved: {}, use: NO_USE, ...ctx }) ?? (ctx.jobLocation?.trim() || null) : null;
  return { question: questionIdentity(f.label, f.key), country };
}

function exactAnswer(f: PersonalField, ctx: PersonalContext): string | null {
  const id = personalIdentity(f, ctx);
  const hit = ctx.saved.exact?.find((e) => questionIdentity(e.question, null) === id.question && (e.country === id.country || CITIZENSHIP.test(id.question)));
  if (!hit || clashesWithSaved(f, hit.answer, ctx)) return null;
  if (f.options?.length) return matchChoices(hit.answer, f.options, f.multiple);
  if (f.fieldType === 'checkbox') return YES_RE.test(hit.answer) ? 'true' : NO_RE.test(hit.answer) ? 'false' : null;
  return hit.answer;
}

/**
 * The saved answers with what the ones given to single employers say about the user as well: pronouns given to one are
 * the user's pronouns, and permission to record holds when every answer about it was the same. An answer about relatives
 * or an office is about that employer only.
 */
export function withLearned(saved: SavedPersonal): SavedPersonal {
  const traits = { ...saved.traits };
  const recordings = new Set<boolean | null>();
  for (const { question, answer } of saved.exact ?? []) {
    const f: PersonalField = { key: '', label: question, fieldType: 'radio', required: true };
    learnInto(traits, learnTrait(f, answer));
    if (standingKey(f) === 'recording') recordings.add(saidRecording(answer));
  }
  const [recording] = recordings.size === 1 ? recordings : [];
  return { ...saved, traits, ...(typeof recording === 'boolean' && saved.facts?.recording === undefined ? { facts: { ...saved.facts, recording } } : {}) };
}

/** Something said before stays, except that "South Asian" says more than "Asian". */
function learnInto(traits: Partial<Record<TraitKey, string>>, said: ReturnType<typeof learnTrait>): void {
  if (said && (!traits[said.key] || (traits[said.key] === 'asian' && said.value.endsWith(' asian')))) traits[said.key] = said.value;
}

/** Everything the user said once for all employers. */
export const standingOf = (saved: SavedPersonal): Partial<Record<StandingKey, boolean>> => ({
  ...saved.standing,
  ...(saved.facts?.recording === undefined ? {} : { recording: saved.facts.recording }),
});

/** May the app use a saved answer for this question, and so also ask for one? */
export function mayUse(f: PersonalField, use: PersonalUse): boolean {
  const kind = personalKind(f);
  if (kind === 'work_eligibility') return use.eligibility;
  if (kind === 'legal') return use.legal;
  if (kind === 'demographic') return use.traits;
  // A recorded interview is a yes or no of the user's own, with a way to refuse. Every other promise is made on the employer's page.
  return kind === 'terms' && use.legal && (standingKey(f) === 'recording' || (factFor(textOf(f)) === 'recording' && !onlyPromises(f.options, f.label)));
}

/** Terms the user reads and answers in the Inbox instead of on the employer's page. */
export function asksTerms(f: PersonalField, use: PersonalUse): boolean {
  const kind = personalKind(f);
  return use.askTerms && (kind === 'terms' || kind === 'signature') && !mayUse(f, use) && canAskTerms(f);
}

/** What the app does by itself with a question about terms, once the user turned that on; null when it is left to them. */
export function handsFreeTerms(f: PersonalField, ctx: PersonalContext): TermsDecision | null {
  const kind = personalKind(f);
  // A no the user gave to exactly this text stands.
  if (ctx.company && ctx.saved.terms?.some((t) => !t.agreed && t.id === termsId(ctx.company!, f))) return null;
  return ctx.use.handsFree && (kind === 'terms' || kind === 'signature') && !mayUse(f, ctx.use) ? decideTerms(f, ctx.signAs) : null;
}

/** The user's saved answer to this question, or null when they have to answer it themselves. */
export function answerPersonal(f: PersonalField, ctx: PersonalContext): string | null {
  const kind = personalKind(f);
  if (!kind || f.fieldType === 'file') return null;
  if (kind === 'terms' || kind === 'signature') {
    const promised = agreementAnswer(f, ctx.use);
    if (promised) return promised;
    const said = ctx.use.askTerms && canAskTerms(f) ? termsAnswer(f, ctx.company, ctx.saved.terms) : null;
    if (said) return said;
  }
  if (kind === 'signature') return null;
  const noTexts = kind === 'terms' ? declineTexts(f) : null;
  if (noTexts) return noTexts;
  const text = textOf(f);
  if (kind === 'terms' && isSurveyConsent(text)) return ctx.use.surveyConsent && f.fieldType === 'checkbox' ? 'true' : null;
  if (kind === 'terms' && ctx.use.privacyNotices) {
    const agreed = privacyAnswer(f, text);
    if (agreed) return agreed;
  }
  if (!mayUse(f, ctx.use)) return null;
  const own = exactAnswer(f, ctx);
  if (own) return own;
  const loc = plain(ctx.jobLocation ?? '');
  const home = plain(ctx.homeCountry ?? '');
  const livesThere = !!home && !!loc && (loc.includes(home) || (ctx.jobCountries ?? []).some((c) => plain(c) === home));
  const standing = standingAnswer(f, standingOf(ctx.saved), livesThere);
  if (standing) return standing;
  const none = ctx.use.legal ? sanctionsList(f, ctx.saved) : null;
  if (none) return none;
  // The list of sanctioned countries is asked as citizenship, residence or location; one saved answer covers all three.
  if (factFor(text) === 'restrictedCountry') return ctx.use.legal ? factAnswer(f, text, ctx.saved) : null;
  if (kind === 'work_eligibility') return overseasCitizen(f, text, ctx.saved) ?? workAnswer(f, text, ctx);
  if (kind === 'demographic') return traitAnswer(f, text, ctx.saved);
  return factAnswer(f, text, ctx.saved);
}

/**
 * From its label alone: can this question be settled in the app (from a saved answer or by asking there) rather than on
 * the employer's page? Used to send waiting applications back once the user has saved their answers.
 */
export function canSettle(label: string, use: PersonalUse): boolean {
  const f: PersonalField = { key: '', label, fieldType: 'select', required: true };
  const kind = personalKind(f);
  if (use.handsFree && (kind === 'terms' || kind === 'signature')) return true;
  if (mayUse(f, use) || mayAgree(label, use) || asksToText(label) || (use.askTerms && mayBeTerms(label))) return true;
  if (kind !== 'terms') return false;
  return isSurveyConsent(textOf(f)) ? use.surveyConsent : use.privacyNotices && isPrivacyNotice(f, textOf(f));
}
