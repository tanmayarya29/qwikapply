import type { ApplyField, FilledValue } from '../ats/ats.types';
import { choiceLimit, splitChoices } from '../../common/form-rules/multi-choice';
import { notAQuestion } from '../../common/form-rules/question-text';
import { isUserOnly } from '../../common/form-rules/user-only';
import { LONGEST_READ, refusing } from '../personal-answers/agreements';
import { AI_HELPED, SKIP_REASONS, asksIfAiHelped, signingDate, wantsNoAi, type SkipReason } from '../personal-answers/hands-free';
import { TERMS_OPTIONS, termsId } from '../personal-answers/terms';
import { standingAnswer, standingKey } from '../personal-answers/standing';
import { answerPersonal, asksTerms, handsFreeTerms, standingOf, mayUse, personalIdentity, personalKind } from '../personal-answers/personal-answers';
import type { PersonalContext, PersonalField } from '../personal-answers/personal-answers';
import { HEARD_RE, RE_WORK_FROM, asksWorkedThere, livesAtJob } from '../profile/derived-answers';
import { normalizeQuestion, resolveAnswer, saysTooLittle, wantsMoreThanYesNo, yesNo } from '../profile/answer-resolver';
import { homeRegion } from '../profile/home-region';
import { historyAnswer, isHistoryField } from '../profile/resume-facts';
import type { ResolverField, ResolverProfile, ResolverQAEntry } from '../profile/answer-resolver';
import type { DerivedContext } from '../profile/derived-answers';
import { takesSeveral } from '../inbox/inbox.types';
import type { InboxQuestion } from '../inbox/inbox.types';
import type { JsonSchema } from '../llm/llm.types';
import * as cheerio from 'cheerio';
import { htmlToText } from '../gmail/security-code';
import type { PendingQuestion } from '../agents/specialized/form-filler.agent';

/**
 * Deciding what to put in an ATS form, BEFORE anything is typed. Pure (no I/O) so it is fully testable.
 * Rule of thumb: a wrong answer is worse than asking, so anything not grounded becomes an Inbox question.
 */

export type FileRole = 'resume' | 'cover_letter' | 'other';

export function fileRole(f: Pick<ApplyField, 'key' | 'label'>): FileRole {
  const text = `${f.key} ${f.label}`;
  if (/cover/i.test(text)) return 'cover_letter';
  if (/resume|\bcv\b|curriculum/i.test(text)) return 'resume';
  return 'other';
}

/** Beyond the user-only questions, the model never decides these either: they are the user's own choices. */
const PERSONAL_CHOICE_RE = /salary|compensation|legal name|postal code|zip code|relocat|notice period|\b(?:in|from) (?:the |our )?office\b|hybrid (?:schedule|role)|contact your current employer|\b(?:relatives?|family members?|close family)\b|\b(?:related to|relationship with)\b[^?]*\b(?:works?|working|employ\w*)\b|\backnowledge and agree\b|\b(?:any|with the) government\b|state-(?:owned|controlled)|\boutside (?:business|professional|employment|work)\b|\bconflicts? of interest\b|\b24 ?[x/]? ?7\b|\bon.?call\b|\binterviewed (?:at|with|for)\b|\b(?:worked|working) at\b[^?]*\bPwC\b|\brank the\b|\bshar(?:e|ing) (?:my|your)\b[^?]*\b(?:partners?|third part\w+|compan(?:y|ies)|affiliates?)\b/i;

/** Only the user may answer this, on the employer's page. */
export const isUserOnlyField = (f: ApplyField): boolean => personalKind(toPersonalField(f)) !== null;

const LLM_TYPES: ApplyField['fieldType'][] = ['text', 'textarea', 'select', 'radio', 'multiselect'];

/** "Do you have experience with X?" with yes and no buttons. A number of years is counted, not read. */
const isExperienceCheck = (f: ApplyField) =>
  (f.options ?? []).length === 2 && f.options!.every((o) => /^(?:yes|no)$/i.test(o.label.trim()))
  && /^(?:do|have|are) you\b/i.test(f.label.trim()) && /\b(?:experience|built|used|worked with|proficien\w*|familiar\w*|understanding|hands.on)\b/i.test(f.label)
  && !/\byears?\b|\byrs?\b|\bminimum\b|\bat least\b|\blast \w+ months?\b/i.test(f.label);

export function isLlmEligible(f: ApplyField): boolean {
  const n = normalizeQuestion(f.label);
  // A name on the resume can be a skill; where the user would work from, or heard of the job, is theirs to say.
  if (standingKey(toResolverField(f)) || asksWorkedThere(n) || RE_WORK_FROM.test(n) || HEARD_RE.test(n)) return false;
  if (f.fieldType === 'checkbox' && !isExperienceCheck(f)) return false;
  if ((f.fieldType === 'text' || f.fieldType === 'textarea') && wantsNoAi(f.label, describeQuestion(f.meta?.descriptionHtml).description)) return false;
  return (LLM_TYPES.includes(f.fieldType) || f.fieldType === 'checkbox') && !PERSONAL_CHOICE_RE.test(`${f.label} ${f.key}`) && !isUserOnlyField(f);
}

const optionLabels = (f: ApplyField): string[] | undefined => f.options?.map((o) => o.label).filter(Boolean);

export function toResolverField(f: ApplyField): ResolverField {
  return {
    key: f.key,
    label: f.label,
    // The rules pick one option the same way as for a select; only the user's own answer can hold several.
    fieldType: (f.fieldType === 'multiselect' ? 'select' : f.fieldType) as ResolverField['fieldType'],
    options: optionLabels(f),
    ...(f.fieldType === 'multiselect' ? { multiple: true } : {}),
    required: f.required,
  };
}

export function toPersonalField(f: ApplyField): PersonalField {
  const { description: fullText, links } = describeQuestion(f.meta?.descriptionHtml, Infinity);
  const description = fullText?.slice(0, MAX_DESCRIPTION);
  return { ...toResolverField(f), ...(description ? { description } : {}), ...(fullText !== description ? { fullText } : {}), ...(links ? { linked: true } : {}), signature: f.meta?.signature === true };
}

/** A work permit, legal or personal question the user agreed to answer here: kept apart from ordinary answers. */
export function toPersonalQuestion(f: ApplyField, ctx: PersonalContext): InboxQuestion {
  const pf = toPersonalField(f);
  if (ctx.company && asksTerms(pf, ctx.use)) {
    const { multiple: _several, max: _most, ...q } = toInboxQuestion(f);
    return { ...q, fieldType: 'radio', options: [...TERMS_OPTIONS], personal: true, terms: { id: termsId(ctx.company, pf), company: ctx.company, refusable: refusing(pf) !== null } };
  }
  return { ...toInboxQuestion(f), personal: true, country: personalIdentity(pf, ctx).country };
}

/** Turn a resolved/accepted answer into the adapter's value shape. */
export function toFilledValue(f: ApplyField, answer: string): FilledValue {
  return { key: f.key, value: f.fieldType === 'multiselect' ? splitChoices(answer) : answer };
}

const MAX_DESCRIPTION = LONGEST_READ;

/** Plain text + links from an adapter's question description (HTML, possibly entity-escaped). */
/** Decodes named and numeric HTML entities (&ldquo; &rsquo; &#8217; …) in plain text. Never parses markup. */
function decodeEntities(text: string): string {
  return cheerio.load(`<div>${text.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>`)('div').text();
}

export function describeQuestion(html: unknown, longest = MAX_DESCRIPTION): { description?: string; links?: { text: string; url: string }[] } {
  if (typeof html !== 'string' || !html.trim()) return {};
  // Some ATS APIs return the HTML entity-escaped (&lt;p&gt; … &amp;ldquo;): decode it once, fully, before parsing.
  const raw = /&lt;\w+/.test(html) && !/<\w+/.test(html) ? decodeEntities(html) : html;
  const links: { text: string; url: string }[] = [];
  const re = /<a\b[^>]*?href\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = re.exec(raw)) && links.length < 10) {
    const url = m[1].trim();
    if (!/^https?:\/\//i.test(url) || links.some((l) => l.url === url)) continue;
    links.push({ text: decodeEntities(htmlToText(m[2])).replace(/\s+/g, ' ').trim() || url, url });
  }
  const description = decodeEntities(htmlToText(raw)).replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, longest);
  return { ...(description ? { description } : {}), ...(links.length ? { links } : {}) };
}

export function toInboxQuestion(f: ApplyField): InboxQuestion {
  const limit = choiceLimit(f.label);
  const { description, links } = describeQuestion(f.meta?.descriptionHtml);
  return {
    key: f.key,
    label: f.label,
    fieldType: f.fieldType === 'multiselect' ? 'select' : f.fieldType,
    ...(f.fieldType === 'multiselect' && (optionLabels(f)?.length ?? 0) > 1 ? { multiple: true, ...(limit ? { max: limit } : {}) } : {}),
    ...(optionLabels(f)?.length ? { options: optionLabels(f) } : {}),
    required: true,
    ...(description ? { description } : {}),
    ...(links ? { links } : {}),
  };
}

/** The form field an Inbox question came from, as far as answering it needs. */
export function fromInboxQuestion(q: InboxQuestion): ApplyField {
  return {
    key: q.key,
    label: q.label,
    fieldType: takesSeveral(q) || (q.fieldType === 'checkbox' && (q.options?.length ?? 0) > 2) ? 'multiselect' : (q.fieldType as ApplyField['fieldType']),
    required: true,
    selector: '',
    ...(q.options?.length ? { options: q.options.map((o) => ({ label: o, value: o })) } : {}),
    ...(q.description ? { meta: { descriptionHtml: q.description } } : {}),
  };
}

/** A question the generic page loop could not answer, as an Inbox question (keyed by selector, else its text). */
export function pendingToInboxQuestion(q: PendingQuestion): InboxQuestion {
  return {
    key: q.selector || normalizeQuestion(q.question).replace(/ /g, '_').slice(0, 80) || 'question',
    label: q.question,
    fieldType: q.fieldType || 'text',
    ...(q.options?.length ? { options: q.options } : {}),
    required: q.required !== false,
  };
}

export interface AgreedTo { by: 'agreed' | 'signed'; value: string; text?: string }

/** Why a job was left alone, as a sentence for the user. */
export const skipText = ({ label, why }: { label: string; why: SkipReason }): string => `The form ${SKIP_REASONS[why]}: “${label.replace(/\s+/g, ' ').trim().slice(0, 160)}”. Nothing was sent. You can still apply on the job page.`;

export interface ResolvedFields {
  values: FilledValue[];
  /** Required, unresolved, safe to try the model on (one batched call). */
  needsLlm: ApplyField[];
  /** Required, unresolved, must go straight to the user. */
  mustAsk: ApplyField[];
  /** Required, answered only by the user, and the user lets the app ask for and keep the answer. */
  personal: ApplyField[];
  /** Fields filled from the user's saved work permit, legal or personal answers: never shown or stored in the open. */
  personalKeys: string[];
  /** Required questions only the user may answer: the application has to be finished in their own browser. */
  userOnly: ApplyField[];
  /** Required file inputs we have no file for (resume missing, cover letter, any other upload). */
  missingFiles: ApplyField[];
  /** What the app agreed to or signed for the user on its own, for the record. */
  agreed: Record<string, AgreedTo>;
  /** Why this job is left alone: its terms bind the user beyond applying, or say something untrue. */
  skip: { label: string; why: SkipReason } | null;
  /** field key -> why a derived answer was chosen (e.g. "Rubrik not in your work history"), for previews. */
  bases: Record<string, string>;
}

export function resolveFields(
  fields: ApplyField[],
  profile: ResolverProfile,
  qa: ResolverQAEntry[],
  resumePath: string | null,
  ctx?: Omit<DerivedContext, 'profile'>,
  personal?: PersonalContext | null,
): ResolvedFields {
  const out: ResolvedFields = { values: [], needsLlm: [], mustAsk: [], personal: [], personalKeys: [], userOnly: [], missingFiles: [], agreed: {}, skip: null, bases: {} };
  const handsFree = !!personal?.use.handsFree;
  const signs = handsFree && fields.some((f) => personalKind(toPersonalField(f)) === 'signature');
  for (const f of fields) {
    if (f.fieldType === 'file') {
      // Only the resume is ever uploaded. Cover letters and other files are skipped unless required.
      if (fileRole(f) === 'resume' && resumePath) out.values.push({ key: f.key, value: { filePath: resumePath } });
      else if (f.required) out.missingFiles.push(f);
      continue;
    }
    if (isUserOnlyField(f)) {
      if (!f.required) continue;
      const pf = toPersonalField(f);
      const own = personal ? answerPersonal(pf, personal) : null;
      if (own) {
        out.values.push(toFilledValue(f, own));
        out.personalKeys.push(f.key);
        const kind = personalKind(pf);
        if (handsFree && (kind === 'terms' || kind === 'signature')) out.agreed[f.key] = { by: 'agreed', value: own === 'true' ? 'Ticked' : own, ...(pf.description ? { text: pf.description.slice(0, 1500) } : {}) };
        continue;
      }
      const decided = personal ? handsFreeTerms(pf, personal) : null;
      if (decided?.do === 'skip') {
        out.skip ??= { label: f.label || f.key, why: decided.why };
        continue;
      }
      if (decided) {
        out.values.push(toFilledValue(f, decided.value));
        out.personalKeys.push(f.key);
        out.agreed[f.key] = { by: decided.do === 'sign' ? 'signed' : 'agreed', value: decided.value === 'true' ? 'Ticked' : decided.value, ...(pf.description ? { text: pf.description.slice(0, 1500) } : {}) };
        continue;
      }
      (personal && (mayUse(pf, personal.use) || (personal.company && asksTerms(pf, personal.use))) ? out.personal : out.userOnly).push(f);
      continue;
    }
    if (isHistoryField(f.key)) {
      const fact = historyAnswer(f.key, ctx?.facts);
      if (fact && fact !== 'skip') {
        out.values.push(toFilledValue(f, fact));
        out.bases[f.key] = 'From your resume';
      } else if (!fact && f.required) out.mustAsk.push(f);
      continue;
    }
    if (handsFree && f.required) {
      const date = signingDate(f, signs);
      const helped = !date && asksIfAiHelped(f.label) ? (f.options?.length ? yesNo(true, toResolverField(f)) : f.fieldType === 'text' || f.fieldType === 'textarea' ? AI_HELPED : null) : null;
      if (date || helped) {
        out.values.push(toFilledValue(f, (date ?? helped)!));
        continue;
      }
    }
    if (notAQuestion(f.label, f.key)) continue;
    const said = personal ? standingAnswer(toResolverField(f), standingOf(personal.saved), livesAtJob(profile, ctx?.jobLocation)) : null;
    if (said) {
      out.values.push(toFilledValue(f, said));
      out.bases[f.key] = 'You answered this once for every employer';
      continue;
    }
    // A list of American states has no true choice for someone in India, whatever was picked on another form.
    const region = homeRegion(toResolverField(f), profile.country);
    if (region !== undefined) {
      if (region) {
        out.values.push(toFilledValue(f, region));
        out.bases[f.key] = `You live in ${profile.country}`;
      } else if (f.required) out.userOnly.push(f);
      continue;
    }
    const r = resolveAnswer(toResolverField(f), profile, qa, ctx);
    if (r.answer) {
      out.values.push(toFilledValue(f, r.answer));
      if (r.basis) out.bases[f.key] = r.basis;
      continue;
    }
    // Unknown optional fields stay empty.
    if (!f.required) continue;
    (isLlmEligible(f) ? out.needsLlm : out.mustAsk).push(f);
  }
  return out;
}

// ------------------------------------------------------------------ grounded LLM fallback

export const FIELD_DECISION_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    answers: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          answer: { type: 'string', nullable: true },
          /** Multi-select ("select all that apply") only: every supported option label. */
          choices: { type: 'array', items: { type: 'string' }, nullable: true },
          evidence: { type: 'string', nullable: true },
        },
        required: ['key', 'answer', 'choices', 'evidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['answers'],
  additionalProperties: false,
};

export const FIELD_DECISION_SYSTEM = [
  'You fill in required fields on a job application for the candidate described below.',
  "Answer a field ONLY when the answer is directly supported by the candidate's resume, profile or previous answers. If it is not, return null for that field. Never guess or invent facts, employers, dates, numbers, skills, or credentials.",
  'For fields with options, the answer must be EXACTLY one of the option labels, copied verbatim.',
  'For multiselect fields ("select all that apply"), put EVERY option the candidate genuinely has in "choices" (exact labels; do not stop at one) and leave "answer" null. Omit catch-alls like "Another…" or "None" unless nothing else applies.',
  'For every non-null answer, set "evidence" to a short verbatim quote (at least 8 characters) copied from the resume, profile or previous answers that supports the answer. No quote means no answer.',
  'Free-text answers say what the candidate did. Never begin one with "Yes", and when the question asks for more than the resume shows (scale, production use, several clouds), return null.',
  'Keep free-text answers short, factual, and in the first person. Return one entry per field key.',
].join('\n');

export function buildFieldDecisionPrompt(args: {
  jobTitle: string;
  company: string;
  jobDescription: string;
  resumeText: string;
  profile: Record<string, unknown>;
  fields: ApplyField[];
  /** The user's earlier answers: a valid source of evidence alongside the resume. */
  qa?: ResolverQAEntry[];
}): string {
  const fields = args.fields.map((f) => ({
    key: f.key,
    label: f.label,
    type: f.fieldType,
    ...(optionLabels(f)?.length ? { options: optionLabels(f) } : {}),
  }));
  return [
    `JOB: ${args.jobTitle} at ${args.company}`,
    `JOB DESCRIPTION (context only, never a source of facts about the candidate):\n${args.jobDescription.slice(0, 4000)}`,
    `CANDIDATE RESUME:\n${args.resumeText.slice(0, 12000)}`,
    `CANDIDATE PROFILE:\n${JSON.stringify(args.profile)}`,
    ...(args.qa?.length ? [`CANDIDATE'S PREVIOUS ANSWERS (also valid evidence):\n${formatQa(args.qa)}`] : []),
    `FIELDS TO ANSWER:\n${JSON.stringify(fields)}`,
  ].join('\n\n');
}

/** Q/A pairs as plain text; shared by the prompt and the grounding corpus so a quote from either verifies. */
export function formatQa(qa: ResolverQAEntry[]): string {
  return qa
    .filter((e) => e.question?.trim() && e.answer?.trim() && !isUserOnly(e.question) && !saysTooLittle(e.question, e.answer))
    .slice(0, 200)
    .map((e) => `Q: ${e.question.trim()}\nA: ${e.answer.trim()}`)
    .join('\n');
}

export interface LlmAnswer {
  key: string;
  answer: string | null;
  choices?: string[] | null;
  evidence: string | null;
}

const CATCH_ALL_RE = /^(none|none of (the|these|the above)|another|other|n\/a|not applicable)\b/i;
const OPTION_STOPWORDS = new Set(['or', 'and', 'the', 'a', 'an', 'of', 'with', 'in', 'any', 'other', 'another', 'similar']);

/** A multiselect choice is grounded when one of its substantive words appears as a word in the evidence corpus. */
export function choiceIsGrounded(label: string, corpusLower: string): boolean {
  const words = label.toLowerCase().split(/[^a-z0-9+#.]+/).filter((w) => w.length >= 2 && !OPTION_STOPWORDS.has(w));
  return words.some((w) => new RegExp(`(^|[^a-z0-9+#])${w.replace(/[.+#]/g, '\\$&')}($|[^a-z0-9+#])`).test(corpusLower));
}

/** Words that ask for more than having done a thing: a resume line about the thing does not show them. */
const ASKS_FOR_MORE = /\b(?:at scale|large[- ]scale|scal\w+|production|high[- ](?:volume|traffic|throughput)|multi\w*|multiple|several|across|expert\w*|extensive|deep|advanced|strong|lead(?:ing)?|led|manag\w+|mentor\w*|years?|fluent|native)\b/i;

/** May a "Yes" to "do you have experience with X?" stand? Only when it asks no more than X and the resume names every X. */
function yesIsShown(label: string, corpusLower: string): boolean {
  if (!/\b(?:experience|built|used|worked with|proficien\w*|familiar\w*|hands.on|knowledge)\b/i.test(label)) return true;
  if (ASKS_FOR_MORE.test(label)) return false;
  const named = [...label.matchAll(/(?<=[\s(/,])[A-Z][\w+#.]*/g)].map((m) => m[0].toLowerCase().replace(/\.$/, '')).filter((w) => w !== 'i');
  return named.length > 0 && named.every((w) => corpusLower.includes(w));
}

/**
 * Accepts only answers that are (a) for a field we asked about, (b) non-empty, (c) for choice fields an
 * exact option label, and (d) backed by an evidence quote that really appears in the resume/profile text.
 * Everything else is dropped, and the field goes to the user.
 */
export function acceptLlmAnswers(
  fields: ApplyField[],
  answers: LlmAnswer[] | undefined,
  groundingCorpus: string,
): { accepted: FilledValue[]; rejectedKeys: string[] } {
  const corpus = normalizeQuestion(groundingCorpus);
  const corpusLower = groundingCorpus.toLowerCase();
  const byKey = new Map((answers ?? []).map((a) => [a.key, a]));
  const accepted: FilledValue[] = [];
  const rejectedKeys: string[] = [];
  for (const f of fields) {
    const a = byKey.get(f.key);
    let answer = typeof a?.answer === 'string' ? a.answer.trim() : '';
    const evidence = normalizeQuestion(typeof a?.evidence === 'string' ? a.evidence : '');
    const grounded = evidence.length >= 8 && corpus.includes(evidence);
    // Multi-select: keep every exact, individually grounded option (catch-alls only when alone).
    if (f.fieldType === 'multiselect' && f.options?.length && Array.isArray(a?.choices) && a!.choices.length) {
      const picked: string[] = [];
      for (const c of a!.choices) {
        const hit = f.options.find((o) => o.label.trim().toLowerCase() === String(c).trim().toLowerCase());
        if (hit && !CATCH_ALL_RE.test(hit.label) && choiceIsGrounded(hit.label, corpusLower) && !picked.includes(hit.label)) picked.push(hit.label);
      }
      if (picked.length && grounded) accepted.push({ key: f.key, value: picked });
      else rejectedKeys.push(f.key);
      continue;
    }
    if (answer && f.options?.length) {
      const hit = f.options.find((o) => o.label.trim().toLowerCase() === answer.toLowerCase());
      answer = hit ? hit.label : '';
    } else if (answer && (f.fieldType === 'select' || f.fieldType === 'radio' || f.fieldType === 'multiselect')) {
      answer = ''; // a choice field without a known option list cannot be validated
    }
    // "No" is never an answer to "Why do you want to work here?", whoever wrote it.
    // The resume shows what the user has done, not what they haven't.
    if (f.fieldType === 'checkbox' && !/^yes$/i.test(answer)) answer = '';
    if (/^yes\b/i.test(answer) && !yesIsShown(f.label, corpusLower)) answer = '';
    if (/^(?:yes|no)\.?$/i.test(answer) && !f.options?.length && wantsMoreThanYesNo(f.label)) answer = '';
    if (answer && grounded) accepted.push(toFilledValue(f, answer));
    else rejectedKeys.push(f.key);
  }
  return { accepted, rejectedKeys };
}
