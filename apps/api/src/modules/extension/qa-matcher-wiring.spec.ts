import { describe, expect, it, vi } from 'vitest';
import { expandRoleKeywords } from '../agents/specialized/job-matcher.agent';
import { ExtensionTasksService } from './extension-tasks.service';

describe('JobMatcherAgent + QALearnerAgent runtime wiring', () => {
  it('expands role synonyms and experience levels deterministically', () => {
    const out = expandRoleKeywords(['SDE'], 4);
    expect(out).toContain('SDE');
    expect(out).toContain('Software Engineer');
    expect(out).toContain('SWE');
    expect(out).toContain('II Software Engineer');
  });

  it('asks QALearnerAgent only for unanswered required non-user-only text questions on a known application and enforces confidence >= 0.7', async () => {
    const prisma: any = {
      applicationProfile: { findUnique: vi.fn(async () => ({})) },
      qAEntry: { findMany: vi.fn(async () => []) },
      application: { findFirst: vi.fn(async () => ({ job: { location: null, countries: [], company: { name: 'Acme' } } })) },
      resume: { findFirst: vi.fn(async () => null) },
    };
    const qaLearner: any = {
      answerQuestion: vi.fn(async (_u: string, q: string) => {
        if (q.includes('distributed systems')) return { answer: 'Built Kafka pipelines', confidence: 0.82, source: 'resume', questionCategory: 'TECHNICAL' };
        return { answer: 'Not sure', confidence: 0.4, source: 'ai_generated', questionCategory: 'CUSTOM' };
      }),
    };
    const svc = new ExtensionTasksService(prisma, {} as any, undefined, undefined, undefined, qaLearner);
    const res = await svc.answers('u1', 'https://jobs.lever.co/acme/1', [
      { key: 'q1', label: 'Describe your experience with distributed systems', fieldType: 'textarea', required: true },
      { key: 'q2', label: 'Do you require visa sponsorship?', fieldType: 'text', required: true },
      { key: 'q3', label: 'What is your favorite side project?', fieldType: 'text', required: true },
      { key: 'q4', label: 'Optional note about anything else', fieldType: 'text', required: false },
      { key: 'q5', label: 'What is your current salary expectation?', fieldType: 'text', required: true },
    ]);
    expect(qaLearner.answerQuestion).toHaveBeenCalledTimes(2);
    expect(res.answers[0]).toMatchObject({ key: 'q1', value: 'Built Kafka pipelines', source: 'ai', userOnly: false });
    expect(res.answers[1]).toMatchObject({ key: 'q2', value: null, userOnly: true });
    expect(res.answers[2]).toMatchObject({ key: 'q3', value: null, source: null });
    expect(res.answers[3]).toMatchObject({ key: 'q4', value: null });
    expect(res.answers[4]).toMatchObject({ key: 'q5', value: null });
  });

  it('skips QALearnerAgent when there is no matching application for the URL', async () => {
    const prisma: any = {
      applicationProfile: { findUnique: vi.fn(async () => ({})) },
      qAEntry: { findMany: vi.fn(async () => []) },
      application: { findFirst: vi.fn(async () => null) },
      resume: { findFirst: vi.fn(async () => null) },
    };
    const qaLearner: any = { answerQuestion: vi.fn() };
    const svc = new ExtensionTasksService(prisma, {} as any, undefined, undefined, undefined, qaLearner);
    await svc.answers('u1', 'https://arbitrary.example/form', [
      { key: 'q1', label: 'Describe your experience with distributed systems', fieldType: 'textarea', required: true },
    ]);
    expect(qaLearner.answerQuestion).not.toHaveBeenCalled();
  });

  it('passes resume text and skills into resolveAnswer for Yes/No experience checks', async () => {
    const prisma: any = {
      applicationProfile: { findUnique: vi.fn(async () => ({ yearsExperience: 4, noticePeriodDays: 30, extra: { noticePeriodDigitsOnly: true } })) },
      qAEntry: { findMany: vi.fn(async () => []) },
      application: { findFirst: vi.fn(async () => ({ job: { location: 'Bengaluru', countries: ['India'], company: { name: 'iMerit' } } })) },
      resume: { findFirst: vi.fn(async () => ({ rawText: 'Built LLM-powered systems on AWS and Docker.', contentJson: { skills: ['AWS', 'Docker', 'Python'] } })) },
      jobPreference: { findUnique: vi.fn(async () => ({ locations: '["Bengaluru"]' })) },
    };
    const svc = new ExtensionTasksService(prisma, {} as any);
    const res = await svc.answers('u1', 'https://www.linkedin.com/jobs/view/1/apply/', [
      { key: 'r1', label: 'Do you have experience working with cloud platforms such as AWS, GCP, or Azure?', fieldType: 'radio', options: ['Yes', 'No'], required: true },
      { key: 'r2', label: 'Do you have hands-on experience developing LLM-powered applications?', fieldType: 'radio', options: ['Yes', 'No'], required: true },
      { key: 'n1', label: 'What is your notice period?', fieldType: 'text', required: true },
    ]);
    expect(res.answers[0]).toMatchObject({ key: 'r1', value: 'Yes', source: 'derived' });
    expect(res.answers[1]).toMatchObject({ key: 'r2', value: 'Yes', source: 'derived' });
    expect(res.answers[2]).toMatchObject({ key: 'n1', value: '30', source: 'profile' });
  });

  it('degrades gracefully when QALearnerAgent throws', async () => {
    const prisma: any = {
      applicationProfile: { findUnique: vi.fn(async () => ({})) },
      qAEntry: { findMany: vi.fn(async () => []) },
      application: { findFirst: vi.fn(async () => ({ job: { location: null, countries: [], company: { name: 'Acme' } } })) },
      resume: { findFirst: vi.fn(async () => null) },
    };
    const qaLearner: any = { answerQuestion: vi.fn(async () => { throw new Error('LLM down'); }) };
    const svc = new ExtensionTasksService(prisma, {} as any, undefined, undefined, undefined, qaLearner);
    const res = await svc.answers('u1', 'https://jobs.lever.co/acme/1', [
      { key: 'q1', label: 'Why are you excited about this engineering role?', fieldType: 'textarea', required: true },
    ]);
    expect(res.answers[0]).toMatchObject({ key: 'q1', value: null, source: null });
  });
});
