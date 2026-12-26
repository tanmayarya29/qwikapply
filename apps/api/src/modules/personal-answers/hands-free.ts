/**
 * What the app does by itself with an employer's terms once the user has turned that on: agree, sign with their name, or
 * leave the job alone. Pure, no I/O, no AI.
 *
 * It never says something untrue about how the application was made, and never binds the user beyond applying. A job
 * that asks for either is skipped, and the user can still apply to it by hand.
 */
import { cleanQuestionText } from '../../common/form-rules/question-text';
import { userOnlyKind } from '../../common/form-rules/user-only';
import type { AgreementField } from './agreements';
import { standingKey } from './standing';

export interface HandsFreeField extends AgreementField {
  key?: string;
  /** All of the help text, where `description` may be cut. */
  fullText?: string;
}

export type TermsDecision = { do: 'agree' | 'sign'; value: string } | { do: 'skip'; why: SkipReason };
export const SKIP_REASONS = { terms_binding: 'asks you to accept terms that would bind you beyond the application', terms_untrue: 'asks you to state that you wrote the application yourself, without help' } as const;
export type SkipReason = keyof typeof SKIP_REASONS;

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const sentences = (s: string) => s.split(/(?<=[.!?:;])\s+|\n+/).map(plain).filter(Boolean);

/** Lasting or costly: gives up a right, limits later work, hands over rights, or takes money. */
const BINDS = /\barbitrat\w+|\bjury\b|\bnon ?compet\w*|\bnon ?solicit\w*|\brestrictive covenant\w*|\bnon ?disclosure\b|\bnda\b|\bconfidentiality agreement\b|\bassign(?:s|ed)?\b.*\b(?:rights?|title|inventions?|intellectual property)\b|\b(?:royalty free|perpetual|irrevocabl\w+)\b|\bindemnif\w+|\bhold harmless\b|\bwaive[sr]?\b|\brelease\b.*\b(?:liabilit\w+|claims?)\b|\bliquidated damages\b|\b(?:pay|payment|refund\w*|reimburse|deposit|fees?)\b.*\b(?:you|i|candidate|applicant) (?:must|will|shall|agree)\b|\b(?:i|you|candidate|applicant) (?:must|will|shall|agree to) (?:pay|refund|reimburse|deposit)\b|\b(?:service|employment) bond\b/;

const ALONE = /\b(?:my|your) own (?:\w+ (?:and )?)?(?:words?|work|writing|experience|thinking|answers?)\b|\boriginal work\b|\b(?:have |i )?personally (?:completed?|wrote|written|prepared|filled)\b|\bcompleted (?:this|the) (?:application|form) (?:myself|alone|without)\b/;
const AI = /\bai\b|\bartificial intelligence\b|\bchatgpt\b|\bllms?\b/;
const NO = /\b(?:without|not|no|never|dont|prohibit\w*|refrain\w*|disqualif\w*|forbid\w*|forbidden)\b/;
/** The application itself, and not only the interviews after it. What the user does there is a promise they can keep. */
const APPLICATION = /\b(?:throughout|during|in|with|for|of|completed?|on|complete) (?:my|this|the|your|an) (?:\w+ )?application\b|\b(?:my|this|your) application\b|\bapplication (?:answers|responses|questions|materials|and)\b|\b(?:answers|responses|information|materials) (?:i|you) (?:have )?(?:provided?|submit\w*|gave)\b/;
const INTERVIEW = /\binterview\w*|\bassessments?\b|\btake ?home\b/;
const WHOLE = /\b(?:throughout|during|in|of) (?:my|this|the|your) (?:\w+ )?application\b(?! process and)|\bapplication (?:and|or) (?:\w+ )?(?:interview|candidacy)|\binterview\w* (?:and|or) application\b/;

const claims = (s: string) => ALONE.test(s) || (AI.test(s) && NO.test(s) && !/\b(?:prefer|opt|we|our|company) (?:not|will|may|do)\b/.test(s));

/** Says that the user made the application alone or without AI. */
export function deniesHelp(texts: string[]): boolean {
  const all = texts.flatMap(sentences);
  const aboutApplication = all.some((s) => APPLICATION.test(s) && !INTERVIEW.test(s));
  return all.some((s) => {
    if (!claims(s)) return false;
    if (INTERVIEW.test(s)) return WHOLE.test(s);
    // "The use of AI will disqualify you", after a sentence about the application.
    return APPLICATION.test(s) || (aboutApplication && !all.some((x) => INTERVIEW.test(x)));
  });
}

/** Says something about the user that only they know, or offers a choice they have their own answer to. */
const ABOUT_USER = /\b(?:relatives?|family members?|spouse)\b|\brelocat\w*|\btravel\w*|\bsalary\b|\bcompensation\b|\bvisa\b|\bsponsor\w*|\bcitizen\w*|\bclearance\b|\bshifts?\b|\bweekends?\b|\bon ?call\b|\bcurrently (?:live|reside|based|located)\b|\bnotice period\b|\b(?:cuba|iran|north korea|syria)\b/;
const RECORDED = /\brecord(?:ed|ings?)?\b|\btranscri\w+|\bnote ?tak\w+/;

const NOTHING = /^(?:please )?(?:select|choose)\b/;
const REFUSES = /^(?:no\b|false\b|opt out\b|(?:i )?(?:do not|dont|disagree|decline|refuse))/;
const ACCEPTS = /^(?:yes\b|opt in\b|true\b|ok\b|okay\b|got it\b|confirm\w*|consent\b|accept\w*|acknowledg\w*|agree\w*|understood\b|by (?:checking|selecting|ticking)\b|ive (?:read|reviewed)\b|i (?:hereby )?(?:have (?:read|reviewed)|will read|agree|accept|acknowledge|consent|confirm|certify|understand|attest)\b)/;

function accepting(f: AgreementField): string | null {
  if (f.fieldType === 'checkbox') return 'true';
  if (!['select', 'radio', 'multiselect'].includes(f.fieldType)) return null;
  const choices = (f.options ?? []).filter((o) => !NOTHING.test(plain(o)) && !REFUSES.test(plain(o)));
  return choices.length === 1 && ACCEPTS.test(plain(choices[0])) ? choices[0] : null;
}

const ASKS_NAME = /\bsignature\b|\be ?sign\w*|\bsign (?:here|below)\b|\b(?:full|legal|your|first and last) name\b|\bby typing\b/;
const ASKS_DATE = /\b(?:todays |current |the )date\b|\band date\b/;
export const longDate = (now: Date) => now.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Kolkata' });

const TAKES_ON = /^i (?:hereby |have read and )?(?:agree|accept|consent)\b/;

/** What to do with this question about the employer's terms; null when it is no such question, or asks for a fact. */
export function decideTerms(f: HandsFreeField, name: string | null | undefined, now = new Date()): TermsDecision | null {
  // "Are you bound by a non-compete?" asks for a fact; "I agree to a non-compete" takes one on.
  if (sentences(cleanQuestionText(f.label)).some((s) => TAKES_ON.test(s) && BINDS.test(s))) return { do: 'skip', why: 'terms_binding' };
  const kind = userOnlyKind(f.label, f.key);
  if (kind && kind !== 'terms' && kind !== 'signature') return null;
  if (standingKey(f as Parameters<typeof standingKey>[0])) return null;
  const parts = [cleanQuestionText(f.label), f.fullText ?? f.description ?? '', ...(f.options ?? [])];
  const text = plain(parts.join(' '));
  if (BINDS.test(text)) return { do: 'skip', why: 'terms_binding' };
  if (deniesHelp(parts)) return { do: 'skip', why: 'terms_untrue' };
  if (ABOUT_USER.test(plain(`${cleanQuestionText(f.label)} ${(f.options ?? []).join(' ')}`)) || RECORDED.test(text.replace(/\b(?:transcription|recording) (?:tools?|services?)\b/g, ' '))) return null;
  const yes = accepting(f);
  if (yes) return { do: 'agree', value: yes };
  if (f.fieldType !== 'text' && f.fieldType !== 'textarea') return null;
  if (!name || !ASKS_NAME.test(text) || /\binitials\b/.test(text)) return null;
  return { do: 'sign', value: ASKS_DATE.test(text) ? `${name}, ${longDate(now)}` : name };
}

const SIGNING_DATE = /^(?:(?:todays|signature|signing|current) date|date (?:signed|of signature)|date)$/;
/** The date box that goes with a signature. A bare "Date" counts only on a form that has one. */
export function signingDate(f: Pick<AgreementField, 'label' | 'fieldType'>, signed: boolean, now = new Date()): string | null {
  const t = plain(cleanQuestionText(f.label));
  if (!SIGNING_DATE.test(t) || (t === 'date' && !signed)) return null;
  if (f.fieldType === 'date') return new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(now);
  return f.fieldType === 'text' ? longDate(now) : null;
}

/** "Did you use AI for this application?" The app did, so the only true answer is yes. */
export const asksIfAiHelped = (label: string): boolean =>
  AI.test(plain(label)) && /^(?:did|have|has|were|was|are)\b/.test(plain(label)) && /\bapplication\b|\bthese (?:answers|responses)\b|\b(?:cover letter|resume|cv)\b/.test(plain(label)) && !NO.test(plain(label));
export const AI_HELPED = 'Yes. I used an AI tool to help prepare this application from my own resume and answers.';

/** A question to be answered without AI, or in the user's own words, is theirs to answer. */
const WITHOUT_AI = /\b(?:do not|dont|without|refrain from|avoid|no)(?: \w+){0,6} (?:ai|artificial intelligence|chatgpt|llms?)\b|\b(?:in|use) your own words\b/;
export const wantsNoAi = (label: string, description?: string): boolean => sentences(`${cleanQuestionText(label)}\n${description ?? ''}`).some((s) => WITHOUT_AI.test(s) && !INTERVIEW.test(s));
