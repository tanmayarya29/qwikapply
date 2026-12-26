/**
 * Three promises a user can let the app make for them: that an employer may contact them about jobs, that they won't
 * use AI in live interviews, and that their details are true. Pure, no I/O, no AI.
 *
 * A form often folds one of these into a longer text. The whole text is read, and anything in it beyond the plain
 * promise sends the question to the user.
 */
import { cleanQuestionText } from '../../common/form-rules/question-text';

export const AGREEMENT_KEYS = ['jobContact', 'noAiInterviews', 'truthful'] as const;
export type AgreementKey = (typeof AGREEMENT_KEYS)[number];

export interface AgreementField {
  label: string;
  fieldType: string;
  options?: string[];
  description?: string;
  signature?: boolean;
}

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** Longer texts are cut when a form is read, so what they end with is unknown. */
export const LONGEST_READ = 4000;

/** Binds the user to more than the three promises, or asks for something else as well. */
const MORE = /\barbitrat\w+|\bterms (?:of|and)\b|\bnon disclosure\b|\bnda\b|\bconfidential\w*|\bproprietary\b|\bwaive\w*|\brelease\b|\bliab\w+|\bauthori[sz]e\b|\bmarketing\b|\bnewsletter\w*|\bbackground\b|\bcredit\b|\bcriminal\b|\breferences?\b|\breference checks?\b|\bsms\b|\btext messages?\b|\bwhatsapp\b|\bthird part(?:y|ies)\b|\baffiliates?\b|\bsubsidiar\w+|\bsignature\b|\bsign(?:ed|ing)?\b|\bundersigned\b|\bnotetaker\w*|\bnote ?tak\w+|\brecord(?:ed|ings?)?\b|\btranscri\w+|\bnon ?compete\b|\brelatives?\b|\bcurrent employer\b|\bpolicies\b|\bai (?:policy|guidelines|usage)\b/;

/** The app helps to write applications, so it never says the user wrote them alone. */
const ALONE = /\b(?:my|your) own\b|\bpersonally\b|\boriginal work\b|\bthinking\b|\bwithout (?:the )?(?:use|help|assistance)\b/;

const CONTACT = /\bcontact (?:me|you)\b.*\b(?:opportunit\w+|openings|vacanc\w+|roles?|positions?)\b|\b(?:retain|keep|hold)(?:ing)?\b.*\bfuture (?:\w+ ){0,2}(?:opportunit\w+|openings|vacanc\w+|roles?|positions?)\b/;
const PERIOD = /\b(\d+|one|two|three|four|five|six|twelve|eighteen|twenty four)(?: \d+)? (day|month|year)s?\b/g;
const NUMBER: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, twelve: 12, eighteen: 18, 'twenty four': 24 };
const DAYS: Record<string, number> = { day: 1, month: 30.5, year: 365 };
const MAX_DAYS = 2 * 366;

/** The user agreed to at most about two years, so a form has to name a period, and none longer than that. */
function shortEnough(text: string): boolean {
  const days = [...text.matchAll(PERIOD)].map(([, n, unit]) => (NUMBER[n] ?? Number(n)) * DAYS[unit]);
  return days.length > 0 && days.every((d) => d <= MAX_DAYS) && !/\bindefinite\w*|\bunlimited\b/.test(text);
}

const AI = /\bai\b|\bartificial intelligence\b|\bchatgpt\b/;
const NOT_USING = /\b(?:do not|dont|not to|will not|wont|refrain from|without) (?:use|using)\b|\bwithout (?:any )?(?:ai|artificial intelligence) (?:assistance|assistants?|help|tools?)\b/;
const LIVE = /\blive (?:\w+ ){0,3}(?:interviews?|conversations?)\b/;
/** Only live interviews: "the interview process" also covers take-home work and written answers. */
const BEYOND_LIVE = /\bassessments?\b|\btake ?home\b|\bassignments?\b|\bany (?:part|stage)\b|\binterview process\b|\bwritten\b|\ball materials\b/;

const WHAT = '(?:information|details|answers|facts|statements|data)';
const TRUE = '(?:true|truthful|accurate|correct)';
const TRUTH = new RegExp(`\\b${WHAT}\\b.*\\b(?:is|are)\\b(?: \\w+){0,2} ${TRUE}\\b|\\b(?:is|are) (?:complete and )?${TRUE}\\b.*\\b${WHAT}\\b`);
const PROMISES = /\b(?:certify|confirm(?:ed)?|attest|declare|acknowledge|agree)\b/;

const AGREES = /^(?:yes|(?:i )?(?:have (?:read|reviewed)|agree|accept|acknowledged?|consent|confirm(?:ed)?|certify|understand)|by checking this box)\b/;
const REFUSES = /^(?:no|i (?:do not|dont|disagree))\b/;

/** The agreeing choice, when the form has exactly one and every other choice is a plain refusal. */
export function agreeing(f: AgreementField): string | null {
  const options = f.options ?? [];
  if (f.fieldType === 'checkbox') return 'true';
  if (!['select', 'radio', 'multiselect'].includes(f.fieldType)) return null;
  const yes = options.filter((o) => AGREES.test(plain(o)));
  return yes.length === 1 && options.every((o) => yes.includes(o) || REFUSES.test(plain(o)) || /^(?:please )?select\b/.test(plain(o))) ? yes[0] : null;
}

/** The refusing choice, when the form has exactly one. A box is refused by leaving it, which a required one does not take. */
export function refusing(f: AgreementField): string | null {
  const no = f.fieldType === 'checkbox' ? [] : (f.options ?? []).filter((o) => REFUSES.test(plain(o)));
  return no.length === 1 ? no[0] : null;
}

/** Which one of the three promises a question asks for, and nothing else; null when in doubt. */
export function agreementKind(f: AgreementField): AgreementKey | null {
  if (f.signature || f.fieldType === 'text' || f.fieldType === 'textarea' || f.fieldType === 'file') return null;
  if ((f.description ?? '').length >= LONGEST_READ) return null;
  const text = plain([cleanQuestionText(f.label), f.description ?? '', ...(f.options ?? [])].join(' '));
  if (MORE.test(text) || ALONE.test(text)) return null;
  const hits: AgreementKey[] = [];
  if (CONTACT.test(text) && shortEnough(text)) hits.push('jobContact');
  if (AI.test(text) && NOT_USING.test(text) && LIVE.test(text) && !BEYOND_LIVE.test(text)) hits.push('noAiInterviews');
  if (TRUTH.test(text) && PROMISES.test(text)) hits.push('truthful');
  return hits.length === 1 ? hits[0] : null;
}

/** The choice that makes the promise, when the user allowed exactly that one. */
export function agreementAnswer(f: AgreementField, use: Record<AgreementKey, boolean>): string | null {
  const kind = agreementKind(f);
  return kind && use[kind] ? agreeing(f) : null;
}

/** From the label alone. "Data Consent" says what it asks only in its help text, so the form is opened again to see. */
export function mayAgree(label: string, use: Record<AgreementKey, boolean>): boolean {
  if (use.jobContact && plain(cleanQuestionText(label)) === 'data consent') return true;
  const kind = agreementKind({ label, fieldType: 'checkbox' });
  return !!kind && use[kind];
}
