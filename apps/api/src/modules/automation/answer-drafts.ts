import type { InboxQuestion } from '../inbox/inbox.types';
import type { JsonSchema } from '../llm/llm.types';
import { normalizeQuestion, saysTooLittle } from '../profile/answer-resolver';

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

/** Tries from before the rules below last changed say nothing about them, so those questions get new ones. */
const RULES_SINCE = Date.parse('2027-01-02T14:30:00Z');

/** How often an answer was tried under the current rules. */
export const triesOf = (q: InboxQuestion): number => (q.draftTriedAt && Date.parse(q.draftTriedAt) >= RULES_SINCE ? q.draftTries ?? 0 : 0);

export const mayTry = (q: InboxQuestion, now = Date.now()): boolean => {
  const tries = triesOf(q);
  return !tries || (tries < MAX_TRIES && now - Date.parse(q.draftTriedAt!) >= RETRY_AFTER);
};

/** Paragraph questions, and shorter ones about what the user has done. Pay, visas, relatives and other personal matters are never drafted. */
export const mayDraft = (q: InboxQuestion, now = Date.now()): boolean =>
  !q.personal && !q.draft && mayTry(q, now) && !q.options?.length && (q.fieldType === 'textarea' || (q.fieldType === 'text' && OPEN.test(q.label)))
  && !/\b(?:salary|compensation|pay|visa|sponsor\w*|relatives?|family|relationship|notice|address|cover letter|start date|referr\w+|links?|urls?)\b/i.test(q.label);

/** For users who let the app answer without asking first. The checks below are then the only ones. */
export const WRITE_SYSTEM = DRAFT_SYSTEM
  .replace('You draft answers to open questions on a job application. The candidate checks every draft before it is used.', 'You write answers to open questions on a job application. They go on the form as you write them, so anything you cannot show must be left out.')
  .replace('Use only what the resume says.', 'Use only what the resume and the previous answers say. The job post tells you what matters for this job, and is never a source of facts about the candidate.')
  .replace('Name the company only when the question itself does.', 'You may name the company and the role.')
  .replace('verbatim quotes from the resume', 'verbatim quotes from the resume or the previous answers')
  .replace('When the resume has nothing on the question, or it asks', 'When it asks about experience with something the resume does not mention, say plainly that you have not worked with it so far, then name the nearest work the resume does show. When it asks')
  .replace('in 40 to 120 words', 'in 40 to 120 words, or as short as the question asks');

/** Open questions the app may write by itself: what `mayDraft` allows, and a letter typed into the form. */
export const mayWrite = (q: InboxQuestion): boolean => {
  const { draft: _draft, draftTries: _tries, draftTriedAt: _at, written: _written, ...fresh } = q;
  return mayDraft(fresh) || (q.fieldType === 'textarea' && !q.personal && /\bcover letter\b/i.test(q.label) && !/\b(?:links?|urls?|upload|attach)\b/i.test(q.label));
};

export const writePrompt = (questions: InboxQuestion[], corpus: { resume: string; answers: string }, job?: { title: string; company: string; description: string }): string =>
  [
    ...(job ? [`JOB: ${job.title} at ${job.company}\n${job.description.slice(0, 4000)}`] : []),
    ...(corpus.answers ? [`PREVIOUS ANSWERS:\n${corpus.answers.slice(0, 8000)}`] : []),
    draftPrompt(questions, corpus.resume),
  ].join('\n\n');

export const draftPrompt = (questions: InboxQuestion[], resume: string): string =>
  `RESUME:\n${resume.slice(0, 12000)}\n\nQUESTIONS:\n${JSON.stringify(questions.map((q) => ({ key: q.key, question: q.label, ...(q.description ? { details: q.description.slice(0, 1000) } : {}) })))}`;

const WORD_VALUE: Record<string, number> = {
  ten: 10, eleven: 11, twelve: 12, thirteen: 13, fourteen: 14, fifteen: 15, sixteen: 16, seventeen: 17, eighteen: 18, nineteen: 19, twenty: 20,
  thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90, hundred: 100, thousand: 1000, million: 1000000, billion: 1000000000,
};
const NUMBER_WORDS = new RegExp(`\\b(?:${Object.keys(WORD_VALUE).join('|')})\\b`, 'g');

const NAME = /(?<![\w@/])(?:[A-Z][\w+#]*(?:\.[a-z]{2,3}\b)?|[a-z]+(?:\.js|\+\+|#))/g;
const DENIES = /\b(?:not|no|never|new to|yet|without|havent|dont|cannot)\b/;
const wordsOf = (s: string) => new Set(s.toLowerCase().replace(/[’']/g, '').split(/[^a-z0-9+#]+/).filter(Boolean));

/**
 * Names a tool, employer or place the resume and earlier answers don't. One the question or the job title names may be
 * mentioned only to say it is not in the user's experience, or as the name of the role.
 */
export function namesUnshown(draft: string, corpus: string, asked: string, job?: { title: string; company: string }): boolean {
  const shown = wordsOf(`${corpus} ${job?.company ?? ''} I Im Ive Id`);
  const title = wordsOf(job?.title ?? '');
  const inQuestion = wordsOf(asked);
  const askedNames = wordsOf([...asked.matchAll(NAME)].filter((m) => m.index !== 0).map((m) => m[0]).join(' '));
  return draft.split(/(?<=[.!?])\s+|\n+/).some((sentence) => {
    const plain = sentence.toLowerCase().replace(/[’']/g, '');
    const denies = DENIES.test(plain);
    const aboutRole = /\b(?:role|position|job|opening|team)\b/.test(plain);
    return [...sentence.matchAll(NAME)].some((m) => {
      const parts = [...wordsOf(m[0])];
      if (parts.every((w) => shown.has(w)) || (aboutRole && parts.every((w) => shown.has(w) || title.has(w)))) return false;
      // The first word of a sentence is only a word, unless the question names it.
      if (m.index === 0) return !denies && parts.every((w) => askedNames.has(w));
      return parts.every((w) => inQuestion.has(w) || title.has(w)) ? !denies : true;
    });
  });
}

/** Keeps a draft only when its quotes are really in the resume and every number in it is too. */
export function checkedDraft(d: { draft?: string | null; evidence?: string[] } | undefined, resume: string): string | null {
  const draft = d?.draft?.trim();
  if (!draft || draft.length > 2000) return null;
  const text = normalizeQuestion(resume);
  const quotes = (d!.evidence ?? []).map(normalizeQuestion).filter((e) => e.length >= 8);
  if (!quotes.length || !quotes.every((e) => text.includes(e))) return null;
  return !/^yes\b/i.test(draft) && numbersShown(draft, resume) ? draft : null;
}

/** Every number in the text, in digits or in words, is in the resume or the earlier answers too. */
function numbersShown(draft: string, corpus: string): boolean {
  const known = normalizeQuestion(corpus).split(' ');
  const inWords = [...draft.toLowerCase().matchAll(NUMBER_WORDS)].map((m) => m[0]);
  if (!inWords.every((w) => known.includes(w) || new RegExp(`(?<![\\d.,])${WORD_VALUE[w]}(?!\\d)`).test(corpus))) return false;
  const numbers = draft.match(/\d+(?:[.,]\d+)*/g) ?? [];
  return numbers.every((n) => new RegExp(`(?<![\\d.,])${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?!\\d)`).test(corpus));
}

export type Draft = { key: string; draft: string | null; evidence: string[] };

/** An answer that may go on a form without the user having read it. */
export function checkedAnswer(d: Draft | undefined, q: InboxQuestion, corpus: { resume: string; answers: string }, job?: { title: string; company: string }): string | null {
  const all = `${corpus.resume}\n${corpus.answers}`;
  const text = checkedDraft(d, all);
  return text && isSafeAnswer(text, q, corpus, job) ? text : null;
}

export const isSafeAnswer = (text: string, q: InboxQuestion, corpus: { resume: string; answers: string }, job?: { title: string; company: string }): boolean =>
  !saysTooLittle(q.label, text) && !namesUnshown(text, `${corpus.resume}\n${corpus.answers}`, `${q.label} ${q.description ?? ''}`, job);

/** The same checks for an answer that came without quotes to compare. */
export const isShownAnswer = (text: string, q: InboxQuestion, corpus: { resume: string; answers: string }, job?: { title: string; company: string }): boolean =>
  text.length <= 2000 && !/^yes\b/i.test(text) && numbersShown(text, `${corpus.resume}\n${corpus.answers}`) && isSafeAnswer(text, q, corpus, job);
