import { describe, expect, it, vi } from 'vitest';
import { ApplicationRepliesService } from './application-replies.service';
import { applicationFor, namesCompany, replyKind } from './reply-kind';

describe('what an employer’s email says', () => {
  it.each([
    ['Interview with Acme', 'Hi Ada, we would like to invite you to an interview. Please pick a time that works for you.', 'interview'],
    ['Next steps', 'Could you share your availability for a call this week?', 'interview'],
    ['Your application to Acme', 'Please book a slot: https://calendly.com/acme/30min', 'interview'],
    ['Acme online test', 'Please complete the coding assessment within 5 days.', 'assessment'],
    ['Assessment completed: Industry Coding Assessment', '| |\n| Assessment completed: Industry Coding Assessment |\n\nHi Ada,\n\nYou have completed the Industry Coding Assessment on December 31st, 2:15 pm PST.\n\nYour score and assessment report will be shared with Acme soon.\n\nWant to keep building your skills? Download our app to practice anytime.', 'assessment_done'],
    ['Reminder', 'You have not completed the coding assessment yet. Please complete the coding assessment today.', 'assessment'],
    ['Your application', 'Thank you for your interest in Acme. Unfortunately, we will not be moving forward with your application.', 'rejection'],
    ['Update', 'After careful review we have decided to move forward with other candidates. We enjoyed the interview.', 'rejection'],
    ['Good news', 'We are pleased to extend you an offer for this role.', 'offer'],
    // Receipts often describe the later steps.
    ['Thank you for applying to Acme', 'We received your application. If your profile fits, we will schedule an interview with you.', 'received'],
    ['Thanks for applying', 'Our interview process has four steps. We may invite you to an interview.', 'received'],
    ['Interview tips for your next application', 'Ten ways to do well.', null],
    ['Your weekly news', 'Nothing about jobs.', null],
    ['Re: hello', 'Thanks!\n\nOn Mon, 1 Jan Ada wrote:\n> please schedule a call with me', null],
  ])('%s', (subject, text, kind) => expect(replyKind(subject, text)).toBe(kind));
});

describe('which application it is about', () => {
  const apps = [{ id: '1', company: 'Acme Labs Inc.', title: 'Backend Engineer' }, { id: '2', company: 'Notion', title: 'Engineer' }, { id: '3', company: 'Orbit', title: 'Engineer' }, { id: '4', company: 'Orbit', title: 'Data Engineer' }];
  const find = (from: string, subject: string, text = '') => applicationFor({ from, subject, text }, apps);
  it('goes by the company’s name as it is written', () => {
    expect(find('Acme <no-reply@greenhouse-mail.io>', 'Hello')?.application?.id).toBe('1');
    expect(find('News <x@example.com>', 'A notion of interviews')).toBeNull();
    // The address alone proves nothing, as anyone can choose the name before the @.
    expect(find('Someone <notion@example.com>', 'Interview')).toBeNull();
    expect(namesCompany('Orbital wrote', 'Orbit')).toBe(false);
  });
  it('needs the title when there are several at one company', () => {
    expect(find('Orbit Hiring <a@ashbyhq.com>', 'Interview')).toEqual({ company: 'Orbit', application: null });
    expect(find('Orbit Hiring <a@ashbyhq.com>', 'Interview', 'for the Data Engineer role')?.application?.id).toBe('4');
  });
});

describe('the stage of an application', () => {
  const now = new Date('2027-01-02T12:00:00Z');
  const sent = new Date('2026-12-28T12:00:00Z');
  const build = (mails: any[], over: any = {}) => {
    const rows = [{ id: 'a1', status: 'submitted', appliedAt: sent, submitAttemptedAt: sent, job: { title: 'Engineer', company: { name: 'Acme' } }, ...over }];
    const timeline: any[] = [];
    const store = new Map<string, string>();
    const prisma: any = {
      gmailConfig: { findMany: async () => [{ userId: 'u1' }] },
      autopilotSettings: { findMany: async () => [] },
      application: {
        findMany: async () => rows.map((r) => ({ ...r })),
        updateMany: async ({ where, data }: any) => ({ count: rows.filter((r) => r.id === where.id && where.status.in.includes(r.status)).map((r) => Object.assign(r, data)).length }),
      },
      applicationTimeline: { findFirst: async ({ where }: any) => timeline.find((t) => t.metadata[where.metadata.path[0]] === where.metadata.equals) ?? null, create: async ({ data }: any) => timeline.push(data) },
      inboxItem: { updateMany: vi.fn(async () => ({ count: 0 })) },
    };
    const notify = vi.fn(async (_u: string, _n: any) => undefined);
    const gmail: any = { applicationMail: vi.fn(async () => mails.map((m, i) => ({ from: 'Acme <jobs@acme.example>', date: new Date('2027-01-01T12:00:00Z'), messageId: `<m${i}>`, ...m }))) };
    const svc = new ApplicationRepliesService(prisma, { get: async (k: string) => store.get(k) ?? null, set: async (k: string, v: string) => void store.set(k, v) } as any, gmail, { notify } as any);
    return { svc, rows, timeline, notify, gmail };
  };
  const invite = { subject: 'Interview invitation', text: 'Please pick a time.' };

  it('follows an interview once, tells the user, and keeps no text of the email', async () => {
    const t = build([invite]);
    expect(await t.svc.runOnce(now)).toBe(1);
    expect(await t.svc.runOnce(now)).toBe(0);
    expect(t.rows[0].status).toBe('interviewing');
    expect(t.notify).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(t.timeline)).not.toContain('pick a time');
    // The first look goes back 30 days, later ones only a little.
    const since = t.gmail.applicationMail.mock.calls.map((c: any[]) => (now.getTime() - c[1].getTime()) / 3_600_000);
    expect(since).toEqual([720, 2]);
  });
  it('counts reminders of one test as one test, and none once it is finished', async () => {
    const test = { from: 'CodeSignal <no-reply@codesignal.com>', subject: 'Complete the Acme assessment', text: 'Please complete the coding assessment.' };
    const open = build([test, { ...test, subject: 'Reminder: complete the Acme assessment' }]);
    await open.svc.runOnce(now);
    expect(open.timeline.map((e: any) => e.details)).toEqual(['Acme sent you a test to take, by email.', 'Acme reminded you of its test, by email.']);
    const t = build([test, { from: 'CodeSignal <no-reply@codesignal.com>', subject: 'Assessment completed', text: 'You have completed the coding assessment. Your score will be shared with Acme.', date: new Date('2027-01-02T10:00:00Z') }]);
    await t.svc.runOnce(now);
    expect(t.timeline.map((e: any) => e.details)).toEqual(['Acme sent you a test to take, by email.', 'You finished the test for Acme, by email.']);
    expect(t.notify).not.toHaveBeenCalled();
  });
  it('takes a later rejection, quietly', async () => {
    const t = build([invite, { subject: 'Update', text: 'We will not be moving forward.', date: new Date('2027-01-02T10:00:00Z') }]);
    await t.svc.runOnce(now);
    expect(t.rows[0].status).toBe('rejected');
    expect(t.notify).toHaveBeenCalledTimes(1);
  });
  it('settles an application the site never confirmed, and ignores mail from before it', async () => {
    const receipt = { subject: 'Thank you for applying to Acme', text: 'We received your application.' };
    const t = build([receipt], { status: 'needs_input', appliedAt: null });
    await t.svc.runOnce(now);
    expect(t.rows[0].status).toBe('submitted');
    expect(t.notify).not.toHaveBeenCalled();
    const early = build([{ ...invite, date: new Date('2026-12-01T12:00:00Z') }]);
    expect(await early.svc.runOnce(now)).toBe(0);
  });
});
