import { describe, expect, it, vi } from 'vitest';
import { planImport, saveAnswers, skipReason } from './saved-answers';

describe('what may be kept', () => {
  it.each([
    ['Do you require visa sponsorship?', 'user_only'],
    ['What is your gender?', 'user_only'],
    ['Password', 'secret'],
    ['Aadhaar number', 'secret'],
    ['Why do you want to work here?', null],
    ['What is your notice period?', null],
  ])('%s', (q, why) => expect(skipReason(q, 'x')).toBe(why));
  it('needs an answer', () => expect(skipReason('Notice period?', ' ')).toBe('empty'));
});

describe('planImport', () => {
  it('prefers the user’s own answer, drops doubles and known questions, and marks everything for review', () => {
    const { add, skipped } = planImport(
      [
        { question: 'Notice period?', answer: '60 days', source: 'ai_generated', usageCount: 9 },
        { question: 'Notice period *', answer: '30 days', source: 'user', usageCount: 0, category: 'logistics' },
        { question: 'Years with Go', answer: '4', source: 'user' },
        { question: 'Are you a citizen?', answer: 'x', source: 'user' },
        { question: null, answer: 'x' },
      ],
      ['years with go'],
    );
    expect(add).toEqual([{ question: 'Notice period', answer: '30 days', category: 'logistics', source: 'pending_review' }]);
    expect(skipped).toMatchObject({ duplicate: 1, already_here: 1, user_only: 1, empty: 1 });
  });
});

it('saveAnswers updates a known question, adds a new one and refuses what is the user’s alone', async () => {
  const qAEntry: any = { findMany: vi.fn(async () => [{ id: 'q1', question: 'Notice period?' }]), update: vi.fn(), create: vi.fn(async () => ({ id: 'q2' })) };
  const n = await saveAnswers({ qAEntry }, 'u1', [
    { question: 'Notice period', answer: '30 days' },
    { question: 'Favourite editor', answer: ' Vim ' },
    { question: 'Do you have a disability?', answer: 'No' },
  ]);
  expect(n).toBe(2);
  expect(qAEntry.update).toHaveBeenCalledWith({ where: { id: 'q1' }, data: { answer: '30 days', source: 'user' } });
  expect(qAEntry.create.mock.calls).toEqual([[{ data: { userId: 'u1', question: 'Favourite editor', answer: 'Vim', source: 'user', category: 'custom' } }]]);
});
