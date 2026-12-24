import { describe, it, expect, vi } from 'vitest';
import { InboxService } from './inbox.service';
import { mergePatches, parseNoticeDays, parseStartDate, profilePatchFromAnswer } from './profile-writeback';
import { resolveAnswer } from '../profile/answer-resolver';

const NOW = new Date('2026-01-10T00:00:00Z');
const q = (label: string, o: any = {}) => ({ key: 'k', label, fieldType: 'radio', required: true, ...o });
const P = (label: string, answer: string) => profilePatchFromAnswer(q(label), answer, NOW);

describe('profilePatchFromAnswer', () => {
  it('relocation', () => {
    expect(P('Are you willing to relocate?', 'Yes')).toEqual({ willingToRelocate: true });
    expect(P('Are you open to relocation?', 'No')).toEqual({ willingToRelocate: false });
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
  it('ignores other, user-only and file questions', () => {
    expect(P('Why do you want to work here?', 'Because')).toEqual({});
    expect(P('What do you identify as?', 'Female')).toEqual({});
    expect(P('Will you require visa sponsorship?', 'No')).toEqual({});
    expect(P('Are you authorized to work in Canada?', 'Yes')).toEqual({});
    expect(P('I acknowledge the Privacy Notice', 'Yes')).toEqual({});
    expect(profilePatchFromAnswer(q('Are you willing to relocate?', { fieldType: 'file' }), 'Yes', NOW)).toEqual({});
    expect(P('Are you willing to relocate?', 'Maybe')).toEqual({});
  });
  it('mergePatches merges extra key-wise', () => {
    expect(mergePatches([{ extra: { a: true } }, { extra: { b: false }, willingToRelocate: true }]))
      .toEqual({ extra: { a: true, b: false }, willingToRelocate: true });
  });
});

describe('InboxService.answer writes canonical answers to the profile', () => {
  function setup(profile: any) {
    const item = {
      id: 'i1', userId: 'u1', applicationId: null, kind: 'question', status: 'open',
      payload: { questions: [
        q('Are you willing to relocate?', { key: 'r', options: ['Yes', 'No'] }),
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

  it('upserts the patch, merging extra, and never keeps visa or demographic answers', async () => {
    const { svc, prisma, qaCreate } = setup({ userId: 'u1', extra: { other: 'x' } });
    await svc.answer('u1', 'i1', { answers: { r: 'No', s: 'No', l: 'Yes', g: 'Female' } });
    const call = prisma.applicationProfile.upsert.mock.calls[0][0];
    expect(call.update).toEqual({ willingToRelocate: false, extra: { other: 'x', lateHoursOk: true } });
    expect(qaCreate.mock.calls.map((c: any) => c[0].data.question)).toEqual(['Are you willing to relocate?', 'Are you able to overlap with US Pacific hours?']);
    expect(JSON.stringify(prisma.inboxItem.updateMany.mock.calls)).not.toMatch(/Female|"s":/);
  });

  it('a profile failure does not break answering', async () => {
    const { svc, prisma } = setup({});
    prisma.applicationProfile.upsert.mockRejectedValue(new Error('db'));
    await expect(svc.answer('u1', 'i1', { answers: { r: 'No', s: 'No', l: 'Yes', g: 'Female' } })).resolves.toBeTruthy();
  });

  it('a stored answer then resolves a different wording', () => {
    const profile: any = { willingToRelocate: false, extra: { lateHoursOk: true } };
    const yn = { fieldType: 'radio' as const, options: ['Yes', 'No'], required: true, key: 'x' };
    expect(resolveAnswer({ ...yn, label: 'Would you be open to relocating for this role?' }, profile, []).answer).toBe('No');
    expect(resolveAnswer({ ...yn, label: 'Can you work overlapping US hours?' }, profile, []).answer).toBe('Yes');
  });
});
