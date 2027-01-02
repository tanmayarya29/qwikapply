import { describe, expect, it, vi } from 'vitest';
import { OpenQuestionsService } from './open-questions.service';
import { notReallyAsked } from './ats-runner.service';

const q = (key: string, label: string, over: any = {}) => ({ key, label, fieldType: 'textarea', required: true, ...over });

function build(items: any[], knownKeys: string[], drafts: any[] = []) {
  const rows = items.map((questions, i) => ({ id: `i${i}`, applicationId: `a${i}`, status: 'open', payload: { questions }, application: { job: { title: 'Engineer', company: { name: 'Acme' } } } }));
  const timeline = vi.fn();
  const prisma: any = {
    inboxItem: {
      findMany: async () => rows.filter((r) => r.status === 'open'),
      updateMany: async ({ where, data }: any) => ({ count: rows.filter((r) => r.id === where.id && r.status === where.status).map((r) => Object.assign(r, data)).length }),
    },
    applicationTimeline: { create: timeline },
  };
  const generateJSON = vi.fn(async () => ({ drafts }));
  const runner: any = {
    knownAnswers: async () => (_job: any, qs: any[]) => new Set(qs.map((x) => x.key).filter((k) => knownKeys.includes(k))),
    resumeText: async () => 'Built a deployment tool in Go.',
    writingFrom: async () => ({ resume: 'Built a deployment tool in Go.', answers: '' }),
  };
  const svc = new OpenQuestionsService(prisma, {} as any, {} as any, runner, { isAvailableFor: async () => true, generateJSON } as any);
  return { svc, rows, timeline, generateJSON, runner };
}

describe('questions already waiting', () => {
  it('takes out what is known and frees a form with nothing left', async () => {
    const t = build([[q('a', 'One')], [q('a', 'One'), q('b', 'Two')], [q('b', 'Two')]], ['a']);
    expect(await t.svc.settle('u1')).toEqual(['a0']);
    expect(t.rows.map((r) => r.status)).toEqual(['answered', 'open', 'open']);
    expect(t.rows[1]).toMatchObject({ title: '1 question for Engineer at Acme', payload: { questions: [{ key: 'b' }] } });
    expect(t.timeline).toHaveBeenCalledTimes(1);
  });

  it('drafts a question once for every form that asks it, and does not try again', async () => {
    const same = 'Describe a tool you built';
    const t = build([[q('x', same)], [q('y', same)], [q('z', 'Tell us about a hard project')]], [], [{ key: 'q1', draft: 'I built a deployment tool in Go.', evidence: ['built a deployment tool'] }, { key: 'q2', draft: 'I ran 12 teams.', evidence: ['built a deployment tool'] }]);
    await (t.svc as any).draft('u1');
    expect(t.rows.map((r) => r.payload.questions[0].draft)).toEqual(['I built a deployment tool in Go.', 'I built a deployment tool in Go.', undefined]);
    await (t.svc as any).draft('u1');
    expect(t.generateJSON).toHaveBeenCalledTimes(1);
  });

  it('writes the answers itself when the user lets it, and keeps only what it cannot write', async () => {
    const pay = { key: 'p', label: 'Expected salary', fieldType: 'text', required: true };
    const t = build([[q('x', 'Describe a tool you built')], [q('y', 'Describe a tool you built'), pay], [q('z', 'Tell us about a hard project')]], [], [{ key: 'q1', draft: 'I built a deployment tool in Go.', evidence: ['built a deployment tool'] }, { key: 'q2', draft: 'I built a hard project in Erlang.', evidence: ['built a deployment tool'] }]);
    await (t.svc as any).answerOpen('u1');
    expect(t.rows.map((r) => r.status)).toEqual(['answered', 'open', 'open']);
    expect(t.rows[2].payload.questions[0].draft).toBeUndefined();
    await (t.svc as any).answerOpen('u1');
    expect(t.generateJSON).toHaveBeenCalledTimes(1);
  });

  it('chooses from a question\'s own list once for every form, and leaves a choice that is not listed', async () => {
    const pick = (key: string) => q(key, 'Which of these did you build?', { fieldType: 'select', options: ['A tool', 'A game'] });
    const t = build([[pick('x')], [pick('y')], [q('z', 'Which did you run?', { fieldType: 'select', options: ['A shop'] })]], []);
    t.runner.chooseFrom = vi.fn(async (_u: string, qs: any[]) => new Map(qs.map((c) => [c.key, 'A tool'])));
    await (t.svc as any).answerOpen('u1');
    expect(t.runner.chooseFrom.mock.calls[0][1]).toHaveLength(2);
    expect(t.rows.map((r) => r.status)).toEqual(['answered', 'answered', 'open']);
  });

  it('knows what was never a question', () => {
    const c = (label: string, over: any = {}) => q(label, label, { fieldType: 'checkbox', required: false, ...over });
    expect(notReallyAsked([c('Yes'), c('JavaScript'), q('pay', 'Current pay')]).map((x) => x.key)).toEqual(['Yes', 'JavaScript']);
    expect(notReallyAsked([c('I agree to the terms'), q('pay', 'Current pay')])).toEqual([]);
    expect(notReallyAsked([q('r', 'Please upload your resume', { options: ['Upload now', 'I will do it later'] })])).toHaveLength(1);
  });

  it('puts away notes about a run once the application went out or asks something newer', async () => {
    const at = (h: number) => new Date(2026, 0, 1, h);
    const note = (id: string, status: string, asked: number[] = []) => ({ id, createdAt: at(10), application: { status, inboxItems: asked.map((h) => ({ createdAt: at(h) })) } });
    const updateMany = vi.fn(async () => ({ count: 2 }));
    const prisma: any = { inboxItem: { findMany: async () => [note('sent', 'submitted'), note('asks', 'needs_input', [11]), note('older', 'needs_input', [9]), note('alone', 'needs_input')], updateMany } };
    const svc = new OpenQuestionsService(prisma, {} as any, {} as any, {} as any, {} as any);
    await (svc as any).closeOutdated();
    expect(updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: { id: { in: ['sent', 'asks'] }, status: 'open' } }));
  });
});
