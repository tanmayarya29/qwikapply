import type { InboxQuestion } from '../inbox/inbox.types';
import type { JsonSchema } from '../llm/llm.types';
import { normalizeQuestion } from '../profile/answer-resolver';

/** Drafts for open questions, for the user to check. A draft is never put in a form by itself. */

export const DRAFT_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    drafts: {
      type: 'array',
      items: {
        type: 'object',
        properties: { key: { type: 'string' }, draft: { type: 'string', nullable: true }, evidence: { type: 'array', items: { type: 'string' } } },
        required: ['key', 'draft', 'evidence'],
        additionalProperties: false,
      },
    },
  },
  required: ['drafts'],
  additionalProperties: false,
};

export const DRAFT_SYSTEM = [
  'You draft answers to open questions on a job application. The candidate checks every draft before it is used.',
  'Use only what the resume says. Never add employers, dates, numbers, tools, skills or results that are not in it, and never claim experience with something it does not mention.',
  'When the question asks about several things and the resume covers some, write about those and say plainly that the others are not in your experience so far.',
  'Never begin with "Yes" or "No": say what was done.',
  'When it asks why the candidate wants the job or the company, say which work in the resume fits it, and claim no feelings, knowledge of the company or plans.',
  'Name the company only when the question itself does.',
  'When the resume has nothing on the question, or it asks for a wish, a date, a place, a personal fact or something only the candidate knows, return null.',
  'For every draft, copy one to three short verbatim quotes from the resume that support it into "evidence".',
  'Write in the first person, plainly, in 40 to 120 words. Return one entry per key.',
].join('\n');

const OPEN = /\b(?:why|motivat\w+|interest\w*|excite\w*|experience|describe|walk us|tell us|project|built|worked (?:on|with)|example|background|accomplish\w*|proud|challeng\w+|technical)\b/i;

/** The model does not always find the quotes, so an empty try is worth another one later. */
const MAX_TRIES = 3;
const RETRY_AFTER = 12 * 3_600_000;

/** Paragraph questions, and shorter ones about what the user has done. Pay, visas, relatives and other personal matters are never drafted. */
export const mayDraft = (q: InboxQuestion, now = Date.now()): boolean =>
  !q.personal && !q.draft && (q.draftTries ?? 0) < MAX_TRIES && now - Date.parse(q.draftTriedAt ?? '1970-01-01') >= RETRY_AFTER && !q.options?.length && (q.fieldType === 'textarea' || (q.fieldType === 'text' && OPEN.test(q.label)))
  && !/\b(?:salary|compensation|pay|visa|sponsor\w*|relatives?|family|relationship|notice|address|cover letter|start date|referr\w+|links?|urls?)\b/i.test(q.label);

export const draftPrompt = (questions: InboxQuestion[], resume: string): string =>
  `RESUME:\n${resume.slice(0, 12000)}\n\nQUESTIONS:\n${JSON.stringify(questions.map((q) => ({ key: q.key, question: q.label, ...(q.description ? { details: q.description.slice(0, 1000) } : {}) })))}`;

const WORD_VALUE: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, million: 1000000, billion: 1000000000,
};
const NUMBER_WORDS = new RegExp(`\\b(?:${Object.keys(WORD_VALUE).join('|')})\\b`, 'g');

/** Keeps a draft only when its quotes are really in the resume and every number in it is too. */
export function checkedDraft(d: { draft?: string | null; evidence?: string[] } | undefined, resume: string): string | null {
  const draft = d?.draft?.trim();
  if (!draft || draft.length > 2000) return null;
  const text = normalizeQuestion(resume);
  const quotes = (d!.evidence ?? []).map(normalizeQuestion).filter((e) => e.length >= 8);
  if (!quotes.length || !quotes.every((e) => text.includes(e))) return null;
  if (/^yes\b/i.test(draft)) return null;
  const inWords = [...draft.toLowerCase().matchAll(NUMBER_WORDS)].map((m) => m[0]);
  if (!inWords.every((w) => text.split(' ').includes(w) || new RegExp(`(?<![\\d.,])${WORD_VALUE[w]}(?!\\d)`).test(resume))) return null;
  const numbers = draft.match(/\d+(?:[.,]\d+)*/g) ?? [];
  return numbers.every((n) => new RegExp(`(?<![\\d.,])${n.replace(/[.,]/g, '\\$&')}(?!\\d)`).test(resume)) ? draft : null;
}
