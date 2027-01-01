import { describe, expect, it, vi } from 'vitest';
import { expandRoleKeywords } from '../agents/specialized/job-matcher.agent';
import { ExtensionTasksService } from './extension-tasks.service';

/** The resume the answers are checked against, and the "Answer, agree and sign for me" switch. */
const RESUME = { rawText: 'Built Kafka pipelines at Initech in 2024.', contentJson: null };
const personal = (handsFree = true): any => ({ context: vi.fn(async () => ({ saved: {}, use: { handsFree } })) });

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
      resume: { findFirst: vi.fn(async () => RESUME) },
    };
    const qaLearner: any = {
      answerQuestion: vi.fn(async (_u: string, q: string) => {
        if (q.includes('distributed systems')) return { answer: 'I built Kafka pipelines at Initech.', confidence: 0.82, source: 'resume', questionCategory: 'TECHNICAL' };
        return { answer: 'Not sure', confidence: 0.4, source: 'ai_generated', questionCategory: 'CUSTOM' };
      }),
    };
    const svc = new ExtensionTasksService(prisma, {} as any, undefined, undefined, personal(), qaLearner);
    const res = await svc.answers('u1', 'https://jobs.lever.co/acme/1', [
      { key: 'q1', label: 'Describe your experience with distributed systems', fieldType: 'textarea', required: true },
      { key: 'q2', label: 'Do you require visa sponsorship?', fieldType: 'text', required: true },
      { key: 'q3', label: 'Which project are you most proud of?', fieldType: 'text', required: true },
      { key: 'q4', label: 'Optional note about anything else', fieldType: 'text', required: false },
      { key: 'q5', label: 'What is your current salary expectation?', fieldType: 'text', required: true },
    ]);
    expect(qaLearner.answerQuestion).toHaveBeenCalledTimes(2);
    expect(res.answers[0]).toMatchObject({ key: 'q1', value: 'I built Kafka pipelines at Initech.', source: 'ai', userOnly: false });
    expect(res.answers[1]).toMatchObject({ key: 'q2', value: null, userOnly: true });
    expect(res.answers[2]).toMatchObject({ key: 'q3', value: null, source: null });
    expect(res.answers[3]).toMatchObject({ key: 'q4', value: null });
    expect(res.answers[4]).toMatchObject({ key: 'q5', value: null });
  });

  it.each([
    ['the switch is off', false, 'I built Kafka pipelines at Initech.'],
    ['it names a tool the resume does not', true, 'I built Kafka and Kubernetes platforms for years.'],
    ['it gives a number the resume does not', true, 'I built Kafka pipelines for 12 teams.'],
    ['it only says yes', true, 'Yes, I have done this many times.'],
  ])('leaves the question to the user when %s', async (_why, on, answer) => {
    const prisma: any = {
      applicationProfile: { findUnique: vi.fn(async () => ({})) },
      qAEntry: { findMany: vi.fn(async () => []) },
      application: { findFirst: vi.fn(async () => ({ job: { title: 'Engineer', location: null, countries: [], company: { name: 'Acme' } } })) },
      resume: { findFirst: vi.fn(async () => RESUME) },
    };
    const qaLearner: any = { answerQuestion: vi.fn(async () => ({ answer, confidence: 0.95, source: 'ai_generated', questionCategory: 'TECHNICAL' })) };
    const svc = new ExtensionTasksService(prisma, {} as any, undefined, undefined, personal(on), qaLearner);
    const res = await svc.answers('u1', 'https://jobs.lever.co/acme/1', [{ key: 'q1', label: 'Describe your experience with distributed systems', fieldType: 'textarea', required: true }]);
    expect(res.answers[0]).toMatchObject({ value: null, source: null });
    expect(qaLearner.answerQuestion).toHaveBeenCalledTimes(on ? 1 : 0);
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
      resume: { findFirst: vi.fn(async () => RESUME) },
    };
    const qaLearner: any = { answerQuestion: vi.fn(async () => { throw new Error('LLM down'); }) };
    const svc = new ExtensionTasksService(prisma, {} as any, undefined, undefined, personal(), qaLearner);
    const res = await svc.answers('u1', 'https://jobs.lever.co/acme/1', [
      { key: 'q1', label: 'Why are you excited about this engineering role?', fieldType: 'textarea', required: true },
    ]);
    expect(qaLearner.answerQuestion).toHaveBeenCalled();
    expect(res.answers[0]).toMatchObject({ key: 'q1', value: null, source: null });
  });
});
