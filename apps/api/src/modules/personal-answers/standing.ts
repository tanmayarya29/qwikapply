/**
 * Questions many employers ask in their own words, which the user answers once for all of them. Pure, no I/O, no AI.
 *
 * Each has one plain wording of ours that is at least as wide as any form's, so the answer to it holds for the form as
 * well. Anything that asks more than that, or asks the opposite, is not matched and goes to the user as it is.
 */
import { cleanQuestionText } from '../../common/form-rules/question-text';
import { yesNo, type ResolverField } from '../profile/answer-resolver';

export const STANDING_KEYS = ['relatives', 'knowsSomeone', 'onCall', 'office', 'recording'] as const;
export type StandingKey = (typeof STANDING_KEYS)[number];

export const STANDING_QUESTIONS: Record<StandingKey, { label: string; description: string; options: [yes: string, no: string] }> = {
  relatives: {
    label: 'Do any relatives, a partner or close friends of yours work at a company you apply to, or at its suppliers?',
    description: 'If you answer yes, we ask you about each company instead.',
    options: ['Yes, at some of them', 'No, at none of them'],
  },
  knowsSomeone: {
    label: 'Do you personally know anyone who works at a company you apply to?',
    description: 'Used on every form that asks this. If you answer yes, we ask you about each company instead.',
    options: ['Yes, at some of them', 'No, at none of them'],
  },
  onCall: {
    label: 'Would you take part in a 24x7 on-call rotation if a job has one?',
    description: 'Used on every form that asks this.',
    options: ['Yes', 'No'],
  },
  office: {
    label: 'Can you work from the job’s office on the days it asks for, and move there first if you live elsewhere?',
    description: 'Used on every form that asks this. We choose “I would relocate” where a form offers it and you don’t live there.',
    options: ['Yes', 'No'],
  },
  recording: {
    label: 'May employers record or transcribe your interviews, such as with an AI notetaker?',
    description: 'Used on every form that asks this. If you say no, we choose to opt out.',
    options: ['Yes', 'No, opt me out'],
  },
};

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

const FAMILY = /\b(?:relatives?|family members?|close family|spouse|personal relationships?|family relatives friends|in a relationship with)\b/;
const AT_WORK = /\b(?:work\w*|employ\w*|relationships? (?:at|with))\b/;
/** Asks about something else as well, or about public office. */
const MORE_THAN_FAMILY = /\boutside (?:business|activit\w+|employment|work)\b|\binvestments?\b|\bgovernment\b|\bsuch a position\b|\bpolitic\w*|\bpublic (?:official|office)\b|\bunderstand\b|\bcertify\b|\bagree\b|\bfinancial interest\b|\bcollected\b|\bconsent\b/;

const KNOWS = /\b(?:do you|you) (?:personally )?(?:know|have) (?:any ?one|any ?body|someone|any (?:current )?(?:employees?|friends?|acquaintances?))\b.*\b(?:work\w*|employ\w*)\b/;
const ON_CALL = /\b24 ?x? ?7\b|\bon ?call\b/;
const WOULD = /\b(?:available|willing|able|comfortable|open to|happy|can you|would you|ok with|okay with)\b/;
const NOT_JUST_ON_CALL = /\bshifts?\b|\bexperience\b|\bhave you\b|\bsalary\b|\btravel\w*|\brelocat\w*|\boffice\b/;

const OFFICE = /\b(?:in|from|at|to) (?:the |our |an |your local |this )?(?:\w+ ){0,5}offices?\b|\bin office\b|\boffice based\b|\bhybrid\b|\bon ?site\b|\bfrom our (?:\w+ ){0,3}hq\b/;
const COMMIT = /\b(?:able|willing|available|commit|confirm|agree|requirement|comfortable|adhere|happy|excited|okay|open to|meet this|does that work|can you)\b/;
const NOT_JUST_OFFICE = /\bsalary\b|\bcompensation\b|\btravel\w*|\bvisa\b|\bsponsor\w*|\bshifts?\b|\bweekends?\b|\bnights?\b|\b24 ?x? ?7\b|\bon ?call\b|\bexperience\b|\bprefer\w*|\bneed to relocate\b|\binternships?\b|^(?:in )?(?:which|what|where)\b/;
/** Asks where the user lives now: only an option that speaks of moving fits someone who lives elsewhere. */
const LIVES = /\b(?:currently|presently) (?:\w+ )?(?:based|located|live|living|reside|residing)\b|\bare you (?:based|located)\b|\byou (?:live|reside)\b/;

const RECORDING = /\brecord(?:ed|ings?|s)?\b.*\binterview\w*|\binterview\w*\b.*\b(?:record(?:ed|ings?|s)?|transcri\w+)\b|\bnote ?takers?\b|\bnotetaking\b|\bbrighthire\b|\bmetaview\b/;
const NOT_JUST_RECORDING = /\barbitrat\w+|\bterms (?:of|and)\b|\bnon disclosure\b|\bbackground check\b|\breference checks?\b|\btalent (?:pool|community)\b|\bexperience\b|\bobject\b|\bpurposes\b|\brefrain from\b/;

/** Which of these a question asks, and nothing more; null when in doubt. */
export function standingKey(f: Pick<ResolverField, 'label' | 'fieldType' | 'options'>): StandingKey | null {
  if (f.fieldType === 'file') return null;
  const t = plain(cleanQuestionText(f.label));
  if (!t || /^if\b/.test(t)) return null;
  const hits: StandingKey[] = [];
  if (FAMILY.test(t) && AT_WORK.test(t) && !MORE_THAN_FAMILY.test(t)) hits.push('relatives');
  if (KNOWS.test(t) && !FAMILY.test(t) && !MORE_THAN_FAMILY.test(t) && !/\b(?:how|where|experience|refer\w*|(?:and|so|please|list|name) who|their name\w*)\b/.test(t)) hits.push('knowsSomeone');
  if (ON_CALL.test(t) && WOULD.test(t) && !NOT_JUST_ON_CALL.test(t)) hits.push('onCall');
  if (OFFICE.test(t) && (COMMIT.test(t) || MOVES_OR_LIVES(f)) && !NOT_JUST_OFFICE.test(t)) hits.push('office');
  if (RECORDING.test(t) && !NOT_JUST_RECORDING.test(t)) hits.push('recording');
  return hits.length === 1 ? hits[0] : null;
}

const MOVES = /\b(?:plan|willing|open|happy|able) to (?:relocat\w*|mov(?:e|ing))\b|\b(?:id|i would|i will|ill|would|will) relocate\b/;
const WONT_MOVE = /\bnot (?:willing|open|able|plan\w*)\b|\b(?:wont|cannot|cant)\b/;
const HERE = /\bi (?:already |currently )?(?:live|reside) (?:here|there|nearby)\b|\bi(?:m| am) (?:already |currently )?(?:based|located) (?:here|there|nearby|in)\b/;
const isMove = (o: string) => MOVES.test(plain(o)) && !WONT_MOVE.test(plain(o).replace(/^no im not based in this location but /, ''));
const isHere = (o: string) => (HERE.test(plain(o)) || /\bi live in the location\b/.test(plain(o))) && !/\bnot\b/.test(plain(o));
const MOVES_OR_LIVES = (f: Pick<ResolverField, 'options'>) => !!f.options?.some(isMove) && !!f.options?.some(isHere);

const only = (options: string[]): string | null => (options.length === 1 ? options[0] : null);

function office(f: ResolverField, value: boolean, livesThere: boolean): string | null {
  const t = plain(cleanQuestionText(f.label));
  const options = f.options ?? [];
  if (!value) {
    const no = LIVES.test(t) ? null : yesNo(false, f);
    return no && /\bno (?:concerns?|problems?|issues?)\b|\bcan commit\b/.test(plain(no)) ? null : no; // "No concerns, I can commit"
  }
  if (livesThere) return only(options.filter(isHere)) ?? (options.some(isMove) ? null : yesNo(true, f));
  const move = only(options.filter(isMove));
  if (move) return move;
  // "Do you live nearby, or are you open to moving?" is a yes; "do you live nearby?" is not.
  if (LIVES.test(t) && !/\bor\b.*\b(?:relocat\w*|move)\b/.test(t)) return null;
  const yes = yesNo(true, f);
  if (yes && f.options?.length && isHere(yes)) return null;
  return yes;
}

const CONSENTS = /\bi (?:\w+ )?(?:consent|agree|accept)\b|\bopt in\b/;
const REFUSES = /\b(?:not|dont|never)\b.*\b(?:consent|agree|record\w*)\b|\bopt(?:ing)? (?:me )?out\b/;

function recording(f: ResolverField, value: boolean): string | null {
  const options = f.options ?? [];
  const refuse = options.filter((o) => REFUSES.test(plain(o)));
  const consent = options.filter((o) => !refuse.includes(o) && CONSENTS.test(plain(o)));
  if (refuse.length || consent.length) return refuse.length === 1 && consent.length === 1 ? (value ? consent[0] : refuse[0]) : null;
  // A bare yes or no fits only a question that asks for permission.
  return /\b(?:consent|agree|comfortable|okay|ok|permission|may we|can we|can \w+ (?:record|transcribe)|allow)\b/.test(plain(f.label)) && options.length ? yesNo(value, f) : null;
}

/** What an answer on an employer's own form says about recording; null when it is not plain. */
export function saidRecording(answer: string): boolean | null {
  const t = plain(answer);
  if (REFUSES.test(t) || /^no\b/.test(t)) return false;
  return CONSENTS.test(t) || t === 'yes' ? true : null;
}

function relatives(f: ResolverField): string | null {
  const none = only((f.options ?? []).filter((o) => /\b(?:dont|do not|no)\b.*\b(?:family|relatives?|relationships?)\b/.test(plain(o))));
  if (none) return none;
  return yesNo(false, f);
}

/** The form's own choice for what the user said once, or null when it does not fit the form. */
export function standingAnswer(f: ResolverField, saved: Partial<Record<StandingKey, boolean>> | undefined, livesThere = false): string | null {
  const key = saved && standingKey(f);
  const value = key ? saved[key] : undefined;
  if (!key || value === undefined) return null;
  if (key === 'relatives') return value ? null : relatives(f); // a yes names nobody, so each form is asked about
  if (key === 'knowsSomeone') return value ? null : yesNo(false, f);
  if (key === 'onCall') return yesNo(value, f);
  if (key === 'recording') return recording(f, value);
  return office(f, value, livesThere);
}

/** What the user chose on our own wording. */
export function standingValue(key: StandingKey, option: string): boolean | null {
  const [yes, no] = STANDING_QUESTIONS[key].options;
  return option === yes ? true : option === no ? false : null;
}
