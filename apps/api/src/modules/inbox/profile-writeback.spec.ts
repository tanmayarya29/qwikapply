import { describe, it, expect, vi } from 'vitest';
import { InboxService } from './inbox.service';
import { mergePatches, parseNoticeDays, parseStartDate, profilePatchFromAnswer } from './profile-writeback';
import { resolveAnswer } from '../profile/answer-resolver';

const NOW = new Date('2026-01-10T00:00:00Z');
const q = (label: string, o: any = {}) => ({ key: 'k', label, fieldType: 'radio', required: true, ...o });
const P = (label: string, answer: string, profile: any = { country: 'India' }) => profilePatchFromAnswer(q(label), answer, profile, NOW);

describe('profilePatchFromAnswer', () => {
  it('sponsorship: No* -> false, Yes* -> true', () => {
    expect(P('Will you now or in the future require visa sponsorship?', 'No, I will not require sponsorship')).toEqual({ requiresSponsorship: false });
    expect(P('Do you require sponsorship?', 'Yes, with visa transfer')).toEqual({ requiresSponsorship: true });
  });
  it('"without sponsorship" inverts', () => {
    expect(P('Can you work without sponsorship?', 'Yes')).toEqual({ requiresSponsorship: false });
  });
  it('relocation', () => {
    expect(P('Are you willing to relocate?', 'Yes')).toEqual({ willingToRelocate: true });
    expect(P('Are you open to relocation?', 'No')).toEqual({ willingToRelocate: false });
  });
  it('work authorization per country (label country, else profile country)', () => {
    expect(P('Are you legally authorized to work in the United States?', 'No')).toEqual({ workAuthorization: { US: 'needs_sponsorship' } });
    expect(P('Are you legally authorized to work in India?', 'Yes', { country: 'India', workAuthorization: { IN: 'citizen' } })).toEqual({ workAuthorization: { IN: 'citizen' } });
    expect(P('Are you authorized to work in Canada?', 'Yes', { workAuthorization: { IN: 'citizen' } })).toEqual({ workAuthorization: { IN: 'citizen', CA: 'work_visa' } });
    expect(P('Are you authorized to work in the US without sponsorship?', 'No')).toEqual({ workAuthorization: { US: 'needs_sponsorship' }, requiresSponsorship: true });
  });
  it('start date only when it parses and is not stale', () => {
    expect(P('Earliest start date', '2026-03-01').earliestStartDate).toEqual(new Date('2026-03-01T00:00:00Z'));
    expect(P('Earliest start date', 'Immediately')).toEqual({});
    expect(P('Earliest start date', '2020-03-01')).toEqual({});
    expect(parseStartDate('March 1, 2026', NOW)).toBeInstanceOf(Date);
  });
  it('notice period', () => {
    expect(P('What is your notice period?', '30 days')).toEqual({ noticePeriodDays: 30 });
    expect(P('What is your notice period?', '2 weeks')).toEqual({ noticePeriodDays: 14 });
    expect(P('What is your notice period?', 'Immediately')).toEqual({ noticePeriodDays: 0 });
    expect(parseNoticeDays('1-3 months')).toBeNull();
  });
  it('late hours flag', () => {
    expect(P('Are you able to overlap with US Pacific hours?', 'Yes')).toEqual({ extra: { lateHoursOk: true } });
    expect(P('Can you work night shifts in US time zones?', 'No')).toEqual({ extra: { lateHoursOk: false } });
  });
  it('privacy acknowledgement only on an explicit Yes', () => {
    const label = 'I acknowledge that I have read Rubrik’s Candidate Privacy Notice';
    expect(P(label, 'Yes')).toEqual({ extra: { acknowledgePrivacyNotices: true } });
    expect(P(label, 'No')).toEqual({});
  });
  it('ignores non-canonical, EEO and file questions', () => {
    expect(P('Why do you want to work here?', 'Because')).toEqual({});
    expect(P('What do you identify as?', 'Female')).toEqual({});
    expect(profilePatchFromAnswer(q('Do you require sponsorship?', { fieldType: 'file' }), 'Yes', {}, NOW)).toEqual({});
    expect(P('Do you require sponsorship?', 'Maybe')).toEqual({});
  });
  it('mergePatches merges extra and workAuthorization key-wise', () => {
    expect(mergePatches([{ extra: { a: true }, workAuthorization: { US: 'x' } }, { extra: { b: false }, workAuthorization: { CA: 'y' }, willingToRelocate: true }]))
      .toEqual({ extra: { a: true, b: false }, workAuthorization: { US: 'x', CA: 'y' }, willingToRelocate: true });
  });
});

describe('InboxService.answer writes canonical answers to the profile', () => {
  function setup(profile: any) {
    const item = {
      id: 'i1', userId: 'u1', applicationId: null, kind: 'question', status: 'open',
      payload: { questions: [
        q('Will you now or in the future require visa sponsorship?', { key: 's', options: ['Yes', 'No'] }),
        q('Are you able to overlap with US Pacific hours?', { key: 'l', options: ['Yes', 'No'] }),
        q('What do you identify as?', { key: 'g', options: ['Male', 'Female', 'Prefer not to say'] }),
      ] },
    };
    const qaCreate = vi.fn(async ({ data }: any) => ({ id: 'q1', ...data }));
    const prisma: any = {
      inboxItem: { findFirst: vi.fn(async () => item), updateMany: vi.fn(async () => ({ count: 1 })), findMany: vi.fn(async () => []) },
      qAEntry: { findMany: vi.fn(async () => []), create: qaCreate, update: vi.fn() },
      applicationProfile: { findUnique: vi.fn(async () => profile), upsert: vi.fn(async () => ({})) },
    };
    return { svc: new InboxService(prisma), prisma, qaCreate };
  }

  it('upserts the patch, merging extra, and never banks EEO answers', async () => {
    const { svc, prisma, qaCreate } = setup({ userId: 'u1', extra: { other: 'x' } });
    await svc.answer('u1', 'i1', { answers: { s: 'No', l: 'Yes', g: 'Female' } });
    const call = prisma.applicationProfile.upsert.mock.calls[0][0];
    expect(call.update).toEqual({ requiresSponsorship: false, extra: { other: 'x', lateHoursOk: true } });
    expect(qaCreate.mock.calls.map((c: any) => c[0].data.question)).not.toContain('What do you identify as?');
  });

  it('a profile failure does not break answering', async () => {
    const { svc, prisma } = setup({});
    prisma.applicationProfile.upsert.mockRejectedValue(new Error('db'));
    await expect(svc.answer('u1', 'i1', { answers: { s: 'No', l: 'Yes', g: 'Female' } })).resolves.toBeTruthy();
  });

  it('a stored answer then resolves a different wording', () => {
    const profile: any = { requiresSponsorship: false, extra: { lateHoursOk: true } };
    const yn = { fieldType: 'radio' as const, options: ['Yes', 'No'], required: true, key: 'x' };
    expect(resolveAnswer({ ...yn, label: 'Do you need work visa sponsorship from us?' }, profile, []).answer).toBe('No');
    expect(resolveAnswer({ ...yn, label: 'Can you work overlapping US hours?' }, profile, []).answer).toBe('Yes');
  });
});
