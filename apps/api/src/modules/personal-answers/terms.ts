/**
 * An employer's own terms, such as an NDA or a rule about AI, read and answered by the user in the Inbox. The answer
 * belongs to that employer and that exact text: a changed word is asked again. Pure, no I/O, no AI.
 */
import { createHash } from 'crypto';
import { cleanQuestionText } from '../../common/form-rules/question-text';
import { userOnlyKind } from '../../common/form-rules/user-only';
import { LONGEST_READ, agreeing, refusing, type AgreementField } from './agreements';

export interface TermsAnswer {
  id: string;
  company: string;
  question: string;
  agreed: boolean;
  at: string;
}

export const TERMS_OPTIONS = ['I agree', 'I don’t agree'] as const;

const plain = (s: string) => s.toLowerCase().replace(/[’']/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

/** The app fills in the form, so it never passes on that the user did so alone. */
const FILLED_ALONE = /\bpersonally\b|\bundersigned\b|\bcompleted (?:this|the) (?:application|form) (?:myself|alone|without)\b/;
/** Nor that its own help with the application was not AI. What the user does in interviews is theirs to promise. */
const ABOUT_APPLICATION = /\b(?:throughout|during|in|with|for) (?:my|this|the|your) application\b/;
const NO_AI_HELP = /\bown (?:words|work)\b|\buse of (?:any )?ai\b|\bwithout (?:the use of |using )?(?:any )?ai\b|\b(?:do|did|have) not use[d]? (?:any )?ai\b/;
const claimsAlone = (text: string) => FILLED_ALONE.test(text) || (ABOUT_APPLICATION.test(text) && NO_AI_HELP.test(text));
const NAMES_DOCUMENT = /\b(?:policy|policies|agreement|terms|notice|guidelines|statement|nda)\b/;
const LONG_ENOUGH_TO_BE_THE_TEXT = 200;

export const termsId = (company: string, f: Pick<AgreementField, 'label' | 'description'>): string =>
  createHash('sha256').update([company, f.label, f.description ?? ''].map(plain).join('|')).digest('hex').slice(0, 16);

/** Can the user read all of it in the Inbox, and answer with a plain yes or no? A typed signature never is one. */
export function canAskTerms(f: AgreementField & { key?: string; linked?: boolean }): boolean {
  if (f.signature || agreeing(f) === null) return false;
  const kind = userOnlyKind(f.label, f.key);
  if (kind && kind !== 'terms' && kind !== 'signature') return false;
  const description = f.description ?? '';
  if (description.length >= LONGEST_READ) return false;
  const text = plain(`${cleanQuestionText(f.label)} ${description}`);
  if (claimsAlone(text)) return false;
  // "I accept the AI policy", with no policy in sight, is read on the employer's page.
  return !NAMES_DOCUMENT.test(text) || !!f.linked || /https?:\/\//.test(f.label) || description.length + f.label.length >= LONG_ENOUGH_TO_BE_THE_TEXT;
}

/** The form's own choice for what the user said about exactly this text, or null when it has none. */
export function termsAnswer(f: AgreementField, company: string | null | undefined, saved: TermsAnswer[] | undefined): string | null {
  if (!company || !saved?.length) return null;
  const id = termsId(company, f);
  const said = saved.find((t) => t.id === id);
  return said ? (said.agreed ? agreeing(f) : refusing(f)) : null;
}

/** From a label alone; the form is opened again to see the rest. */
export const mayBeTerms = (label: string): boolean => {
  const kind = userOnlyKind(label);
  return (kind === 'terms' || kind === 'signature') && !/\btype your\b|\bby typing\b|\bfull name\b/.test(plain(label)) && !claimsAlone(plain(label));
};
