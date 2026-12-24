import { describe, it, expect, vi } from 'vitest';
import {
  ApplicationProfileService,
  estimateYearsExperience,
  parseResumeDate,
  splitLocation,
  splitName,
} from './application-profile.service';

const NOW = new Date('2026-06-01T00:00:00Z');

function setup(profile: any, resumeContent: any | null) {
  const prisma: any = {
    applicationProfile: {
      upsert: vi.fn().mockResolvedValue(profile),
      update: vi.fn().mockImplementation(async (a: any) => ({ ...profile, ...a.data })),
      findUnique: vi.fn().mockResolvedValue(profile),
    },
    resume: {
      findFirst: vi.fn().mockResolvedValue(resumeContent === null ? null : { contentJson: typeof resumeContent === 'string' ? resumeContent : JSON.stringify(resumeContent) }),
    },
  };
  return { svc: new ApplicationProfileService(prisma), prisma };
}

const resume = {
  personalInfo: { name: 'Asha Kumari Rao', email: 'a@b.co', phone: '123', location: 'Bengaluru, India', linkedin: 'linkedin.com/in/asha', github: 'https://github.com/asha', website: '' },
  experience: [
    { startDate: 'Jan 2018', endDate: 'Dec 2020' },
    { startDate: '2021-02', endDate: 'Present' },
  ],
};

describe('prefillFromResume', () => {
  it('fills empty fields only', async () => {
    const { svc, prisma } = setup({ userId: 'u1', firstName: 'Custom', lastName: null, email: '' }, resume);
    await svc.prefillFromResume('u1', NOW);
    const data = prisma.applicationProfile.update.mock.calls[0][0].data;
    expect(data.firstName).toBeUndefined();
    expect(data.lastName).toBe('Kumari Rao');
    expect(data.email).toBe('a@b.co');
    expect(data.city).toBe('Bengaluru');
    expect(data.country).toBe('India');
    expect(data.linkedinUrl).toBe('https://linkedin.com/in/asha');
    expect(data.githubUrl).toBe('https://github.com/asha');
    expect(data.portfolioUrl).toBeUndefined();
    expect(data.yearsExperience).toBe(8);
    expect(prisma.applicationProfile.update.mock.calls[0][0].where).toEqual({ userId: 'u1' });
  });
  it('scopes resume lookup to the user master resume', async () => {
    const { svc, prisma } = setup({ userId: 'u1' }, resume);
    await svc.prefillFromResume('u1', NOW);
    expect(prisma.resume.findFirst.mock.calls[0][0].where).toEqual({ userId: 'u1', type: 'master' });
  });
  it('no update when nothing to fill', async () => {
    const full = { userId: 'u1', firstName: 'a', lastName: 'b', email: 'e', phone: 'p', city: 'c', country: 'k', linkedinUrl: 'l', githubUrl: 'g', yearsExperience: 1 };
    const { svc, prisma } = setup(full, resume);
    await svc.prefillFromResume('u1', NOW);
    expect(prisma.applicationProfile.update).not.toHaveBeenCalled();
  });
  it('returns profile when no resume or bad JSON', async () => {
    const a = setup({ userId: 'u1' }, null);
    expect(await a.svc.prefillFromResume('u1', NOW)).toEqual({ userId: 'u1' });
    const b = setup({ userId: 'u1' }, 'not json');
    await b.svc.prefillFromResume('u1', NOW);
    expect(b.prisma.applicationProfile.update).not.toHaveBeenCalled();
  });
});

describe('profile get/update', () => {
  it('get upserts empty', async () => {
    const { svc, prisma } = setup({ userId: 'u1' }, null);
    await svc.get('u1');
    expect(prisma.applicationProfile.upsert).toHaveBeenCalledWith({ where: { userId: 'u1' }, create: { userId: 'u1' }, update: {} });
  });
  it('update converts earliestStartDate to Date', async () => {
    const { svc, prisma } = setup({ userId: 'u1' }, null);
    await svc.update('u1', { city: 'X', earliestStartDate: '2026-02-01' });
    const a = prisma.applicationProfile.upsert.mock.calls[0][0];
    expect(a.update.city).toBe('X');
    expect(a.update.earliestStartDate).toEqual(new Date('2026-02-01'));
  });
});

describe('extra answers', () => {
  it('an update keeps the yes/no flags', async () => {
    const { svc, prisma } = setup({ userId: 'u1', extra: { lateHoursOk: true } }, null);
    await svc.update('u1', { extra: { hobby: 'chess' } });
    expect(prisma.applicationProfile.upsert.mock.calls[0][0].update.extra).toEqual({ lateHoursOk: true, hobby: 'chess' });
  });
  it('drops visa, legal and personal answers saved under a custom name', async () => {
    const { svc, prisma } = setup({ userId: 'u1' }, null);
    await svc.update('u1', { extra: { hobby: 'chess', visaStatus: 'H1B', Gender: 'x', 'Criminal record': 'no' } });
    expect(prisma.applicationProfile.upsert.mock.calls[0][0].update.extra).toEqual({ hobby: 'chess' });
  });
});

describe('helpers', () => {
  it('splitName', () => {
    expect(splitName('Madonna')).toEqual({ firstName: 'Madonna' });
    expect(splitName('  A  B  C ')).toEqual({ firstName: 'A', lastName: 'B C' });
    expect(splitName('')).toEqual({});
    expect(splitName(5)).toEqual({});
    expect(splitName('Kiran R. Rao')).toEqual({ firstName: 'Kiran', lastName: 'Rao' });
    expect(splitName('Kiran R.')).toEqual({ firstName: 'Kiran', lastName: 'R.' });
  });
  it('splitLocation', () => {
    expect(splitLocation('San Francisco, CA')).toEqual({ city: 'San Francisco', country: 'United States' });
    expect(splitLocation('Smallville, KS')).toEqual({ city: 'Smallville' });
    expect(splitLocation('Indore, Madhya Pradesh')).toEqual({ city: 'Indore', country: 'India' });
    expect(splitLocation('Karnataka, India')).toEqual({ country: 'India' });
    expect(splitLocation('San Francisco, CA, USA')).toEqual({ city: 'San Francisco', country: 'USA' });
    expect(splitLocation('Berlin')).toEqual({ city: 'Berlin', country: 'Germany' });
    expect(splitLocation('Remote')).toEqual({});
    expect(splitLocation(undefined)).toEqual({});
  });
  it('parseResumeDate', () => {
    expect(parseResumeDate('March 2020', NOW)).toEqual(new Date(Date.UTC(2020, 2, 1)));
    expect(parseResumeDate('03/2020', NOW)).toEqual(new Date(Date.UTC(2020, 2, 1)));
    expect(parseResumeDate('2019', NOW)).toEqual(new Date(Date.UTC(2019, 0, 1)));
    expect(parseResumeDate('Present', NOW)).toEqual(NOW);
    expect(parseResumeDate('sometime', NOW)).toBeNull();
    for (const d of ["Sept '21", 'Sep-2021', '15 September 2021', '2021/09', '09.2021']) expect(parseResumeDate(d, NOW)).toEqual(new Date(Date.UTC(2021, 8, 1)));
  });
  it('counts overlapping jobs once and leaves gaps out', () => {
    expect(estimateYearsExperience([{ startDate: 'Jan 2018', endDate: 'Dec 2019' }, { startDate: 'Jan 2019', endDate: 'Dec 2019' }, { startDate: 'Jan 2023', endDate: 'Dec 2023' }], NOW)).toBe(3);
  });
  it('writes an all-capitals name the way a form expects it', () => {
    expect(splitName("KIRAN D'SOUZA-RAO")).toEqual({ firstName: 'Kiran', lastName: "D'Souza-Rao" });
  });
  it('estimateYearsExperience returns null when unparseable', () => {
    expect(estimateYearsExperience([{ startDate: 'x' }], NOW)).toBeNull();
    expect(estimateYearsExperience(undefined, NOW)).toBeNull();
  });
});

describe('setUpFromResume', () => {
  const build = (over: { extra?: any; prefs?: any; resume?: any } = {}) => {
    let profile: any = { userId: 'u1', extra: over.extra ?? {}, country: null, salaryCurrency: 'USD', salaryExpectation: null, yearsExperience: null, updatedAt: new Date(1) };
    const prisma: any = {
      applicationProfile: {
        upsert: vi.fn(async () => profile),
        update: vi.fn(async (a: any) => (profile = { ...profile, ...a.data, updatedAt: new Date(2) })),
      },
      resume: { findFirst: vi.fn(async () => (over.resume === null ? null : { contentJson: { ...resume, experience: [{ role: 'Backend Engineer', startDate: '2020', endDate: 'Present' }] } })) },
      jobPreference: { findUnique: vi.fn(async () => over.prefs ?? null), upsert: vi.fn(async () => ({})) },
      autopilotSettings: { upsert: vi.fn(async () => ({})), updateMany: vi.fn(async () => ({ count: 1 })) },
    };
    return { svc: new ApplicationProfileService(prisma), prisma, profile: () => profile };
  };

  it('fills blank settings, says which, and marks it done', async () => {
    const t = build();
    expect(await t.svc.setUpFromResume('u1', 'Asia/Kolkata')).toEqual({ filled: ['details', 'roles', 'locations', 'experience', 'timezone'] });
    expect(t.prisma.jobPreference.upsert.mock.calls[0][0].update).toMatchObject({ keywords: ['Backend Engineer'], locations: ['India', 'Remote'] });
    expect(t.prisma.autopilotSettings.updateMany).toHaveBeenCalledWith({ where: { userId: 'u1', timezone: 'UTC' }, data: { timezone: 'Asia/Kolkata' } });
    expect(t.profile()).toMatchObject({ salaryCurrency: 'INR', salaryExpectation: null, extra: { autoSetupDone: true } });
  });
  it('never replaces what the user chose', async () => {
    const t = build({ prefs: { keywords: ['Designer'], locations: ['Berlin'], experienceLevels: ['entry'], experienceLevel: 'Entry', maxYearsRequired: null } });
    await t.svc.setUpFromResume('u1');
    expect(t.prisma.jobPreference.upsert).not.toHaveBeenCalled();
    expect(t.prisma.autopilotSettings.updateMany).not.toHaveBeenCalled();
  });
  it('runs once, and waits for a resume', async () => {
    const done = build({ extra: { autoSetupDone: true } });
    expect(await done.svc.setUpFromResume('u1', 'Asia/Kolkata')).toEqual({ filled: [] });
    expect(done.prisma.applicationProfile.update).not.toHaveBeenCalled();
    const none = build({ resume: null });
    expect(await none.svc.setUpFromResume('u1')).toEqual({ filled: [] });
    expect(none.prisma.applicationProfile.update).not.toHaveBeenCalled();
  });
});
