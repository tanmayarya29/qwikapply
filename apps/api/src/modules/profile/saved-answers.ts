import { cleanQuestionText, notAQuestion } from '../../common/form-rules/question-text';
import { isUserOnly } from '../../common/form-rules/user-only';
import type { PrismaService } from '../prisma/prisma.service';
import { questionIdentity } from './answer-resolver';

/** Secrets and identity numbers have no place among saved answers. */
const SECRET = /\b(password|passcode|pin code for|one time|otp|cvv|(credit|debit) card|card number|bank account|iban|aadhaa?r|pan (card|number)|social security|ssn|national id|tax id)\b/i;

export type Skip = 'user_only' | 'secret' | 'not_a_question' | 'empty';

/** Why this answer must not be kept, or null. */
export function skipReason(question: string, answer: string, key?: string | null): Skip | null {
  if (!questionIdentity(question, key)) return 'empty';
  if (isUserOnly(question, key)) return 'user_only';
  if (SECRET.test(`${question} ${key ?? ''}`.replace(/[_-]+/g, ' '))) return 'secret';
  if (notAQuestion(question, key)) return 'not_a_question';
  return answer.trim() ? null : 'empty';
}

export interface NewAnswer {
  question: string;
  answer: string;
  key?: string | null;
}

/** Keeps answers the user just gave. The same question asked in other words of the same form is updated, not doubled. */
export async function saveAnswers(prisma: Pick<PrismaService, 'qAEntry'>, userId: string, answers: NewAnswer[]): Promise<number> {
  const existing = await prisma.qAEntry.findMany({ where: { userId }, select: { id: true, question: true } });
  const byNorm = new Map(existing.map((e) => [questionIdentity(e.question, null), e.id]));
  let saved = 0;
  for (const a of answers) {
    if (skipReason(a.question, a.answer, a.key)) continue;
    const norm = questionIdentity(a.question, a.key);
    const answer = a.answer.trim();
    const id = byNorm.get(norm);
    if (id) {
      await prisma.qAEntry.update({ where: { id }, data: { answer, source: 'user' } });
    } else {
      const created = await prisma.qAEntry.create({ data: { userId, question: a.question || norm, answer, source: 'user', category: 'custom' } });
      byNorm.set(norm, created?.id ?? norm);
    }
    saved++;
  }
  return saved;
}

export interface OldAnswer {
  question: string | null;
  answer: string | null;
  category?: string | null;
  source?: string | null;
  usageCount?: number | null;
}

/** What to bring over from another copy of the app. Everything waits for the user's check before any form uses it. */
export function planImport(rows: OldAnswer[], existingQuestions: string[]) {
  const have = new Set(existingQuestions.map((q) => questionIdentity(q, null)));
  const skipped: Record<Skip | 'duplicate' | 'already_here', number> = { user_only: 0, secret: 0, not_a_question: 0, empty: 0, duplicate: 0, already_here: 0 };
  const rank = (r: OldAnswer) => (r.source === 'user' ? 2 : r.source === 'resume' ? 1 : 0);
  // The user's own words first, then what was used most.
  const best = [...rows].sort((a, b) => rank(b) - rank(a) || (b.usageCount ?? 0) - (a.usageCount ?? 0));
  const seen = new Set<string>();
  const add: { question: string; answer: string; category: string; source: 'pending_review' }[] = [];
  for (const r of best) {
    const question = cleanQuestionText(r.question ?? '').trim();
    const answer = (r.answer ?? '').trim();
    const why = skipReason(question, answer);
    const norm = questionIdentity(question, null);
    if (why) skipped[why]++;
    else if (have.has(norm)) skipped.already_here++;
    else if (seen.has(norm)) skipped.duplicate++;
    else {
      seen.add(norm);
      add.push({ question, answer, category: r.category?.trim().toLowerCase() || 'custom', source: 'pending_review' });
    }
  }
  return { add, skipped };
}
