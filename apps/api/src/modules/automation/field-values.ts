import type { ApplyField, FilledValue } from '../ats/ats.types';
import { notAQuestion } from '../../common/form-rules/question-text';
import { isUserOnly } from '../../common/form-rules/user-only';
import { LONGEST_READ } from '../personal-answers/agreements';
import { answerPersonal, mayUse, personalIdentity, personalKind } from '../personal-answers/personal-answers';
import type { PersonalContext, PersonalField } from '../personal-answers/personal-answers';
import { RE_WORK_FROM, asksWorkedThere } from '../profile/derived-answers';
import { normalizeQuestion, resolveAnswer, wantsMoreThanYesNo } from '../profile/answer-resolver';
import type { ResolverField, ResolverProfile, ResolverQAEntry } from '../profile/answer-resolver';
import type { DerivedContext } from '../profile/derived-answers';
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

export function isLlmEligible(f: ApplyField): boolean {
  const n = normalizeQuestion(f.label);
  // A name on the resume can be a skill, and where the user would work from is theirs to say.
  if (asksWorkedThere(n) || RE_WORK_FROM.test(n)) return false;
  return LLM_TYPES.includes(f.fieldType) && !PERSONAL_CHOICE_RE.test(`${f.label} ${f.key}`) && !isUserOnlyField(f);
}

const optionLabels = (f: ApplyField): string[] | undefined => f.options?.map((o) => o.label).filter(Boolean);

export function toResolverField(f: ApplyField): ResolverField {
  return {
    key: f.key,
    label: f.label,
    // The resolver has no multiselect; one option is picked the same way as a select.
    fieldType: (f.fieldType === 'multiselect' ? 'select' : f.fieldType) as ResolverField['fieldType'],
    options: optionLabels(f),
    required: f.required,
  };
}

export function toPersonalField(f: ApplyField): PersonalField {
  const { description } = describeQuestion(f.meta?.descriptionHtml);
  return { ...toResolverField(f), ...(description ? { description } : {}), signature: f.meta?.signature === true };
}

/** A work permit, legal or personal question the user agreed to answer here: kept apart from ordinary answers. */
export function toPersonalQuestion(f: ApplyField, ctx: PersonalContext): InboxQuestion {
  return { ...toInboxQuestion(f), personal: true, country: personalIdentity(toPersonalField(f), ctx).country };
}

/** Turn a resolved/accepted answer into the adapter's value shape. */
export function toFilledValue(f: ApplyField, answer: string): FilledValue {
  return { key: f.key, value: f.fieldType === 'multiselect' ? [answer] : answer };
}

const MAX_DESCRIPTION = LONGEST_READ;

/** Plain text + links from an adapter's question description (HTML, possibly entity-escaped). */
/** Decodes named and numeric HTML entities (&ldquo; &rsquo; &#8217; …) in plain text. Never parses markup. */
function decodeEntities(text: string): string {
  return cheerio.load(`<div>${text.replace(/</g, '&lt;').replace(/>/g, '&gt;')}</div>`)('div').text();
}

export function describeQuestion(html: unknown): { description?: string; links?: { text: string; url: string }[] } {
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
  const description = decodeEntities(htmlToText(raw)).replace(/[ \t]*\n[ \t]*/g, '\n').replace(/\n{3,}/g, '\n\n').trim().slice(0, MAX_DESCRIPTION);
  return { ...(description ? { description } : {}), ...(links.length ? { links } : {}) };
}

export function toInboxQuestion(f: ApplyField): InboxQuestion {
  const { description, links } = describeQuestion(f.meta?.descriptionHtml);
  return {
    key: f.key,
    label: f.label,
    // The Inbox answers one value; a multiselect is asked as a single choice.
    fieldType: f.fieldType === 'multiselect' ? 'select' : f.fieldType,
    ...(optionLabels(f)?.length ? { options: optionLabels(f) } : {}),
    required: true,
    ...(description ? { description } : {}),
    ...(links ? { links } : {}),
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
  const out: ResolvedFields = { values: [], needsLlm: [], mustAsk: [], personal: [], personalKeys: [], userOnly: [], missingFiles: [], bases: {} };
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
      } else (personal && mayUse(pf, personal.use) ? out.personal : out.userOnly).push(f);
      continue;
    }
    if (notAQuestion(f.label, f.key)) continue;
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
    .filter((e) => e.question?.trim() && e.answer?.trim() && !isUserOnly(e.question))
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
    if (/^(?:yes|no)\.?$/i.test(answer) && !f.options?.length && wantsMoreThanYesNo(f.label)) answer = '';
    if (answer && grounded) accepted.push(toFilledValue(f, answer));
    else rejectedKeys.push(f.key);
  }
  return { accepted, rejectedKeys };
}
