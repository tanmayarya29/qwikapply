import 'reflect-metadata';
import { describe, it, expect, vi } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { UpdatePreferencesDto } from './dto/users.dto';
import { UsersService } from './users.service';

const check = (body: unknown) => validate(plainToInstance(UpdatePreferencesDto, body), { whitelist: true, forbidNonWhitelisted: true });

describe('UpdatePreferencesDto', () => {
  it('accepts the full preferences form', async () => {
    expect(await check({
      roles: 'Designer, Researcher', locations: 'Berlin', experienceLevel: 'Senior', salaryMin: 90000,
      workModes: ['remote', 'hybrid'], employmentTypes: ['full_time'], includeKeywords: ['design systems'], excludeKeywords: ['unpaid'],
    })).toEqual([]);
  });
  it('rejects unknown work modes, bad salary and unknown fields', async () => {
    expect((await check({ workModes: ['moon'] })).length).toBeGreaterThan(0);
    expect((await check({ employmentTypes: ['gig'] })).length).toBeGreaterThan(0);
    expect((await check({ salaryMin: -5 })).length).toBeGreaterThan(0);
    expect((await check({ excludeKeywords: 'unpaid' })).length).toBeGreaterThan(0);
    expect((await check({ surprise: true })).length).toBeGreaterThan(0);
  });
});

describe('UpdatePreferencesDto: search targeting', () => {
  it('accepts the new fields', async () => {
    expect(await check({
      experienceLevels: ['entry', 'internship'], maxYearsRequired: 1, graduationYears: [2025, 2026], postedWithin: 'week',
      searchAllCombinations: false, sendLevelFilter: true,
    })).toEqual([]);
    expect(await check({ maxYearsRequired: null })).toEqual([]);
    expect(await check({ maxYearsRequired: 0, graduationYears: [] })).toEqual([]);
  });
  it('rejects out-of-range or unknown values', async () => {
    for (const body of [
      { experienceLevels: ['wizard'] }, { maxYearsRequired: 16 }, { maxYearsRequired: -1 }, { maxYearsRequired: 1.5 },
      { graduationYears: [1999] }, { graduationYears: [2101] }, { graduationYears: [2020, 2021, 2022, 2023, 2024, 2025, 2026] },
      { graduationYears: ['2025'] }, { postedWithin: 'year' }, { searchAllCombinations: 'yes' }, { sendLevelFilter: 1 },
    ]) expect((await check(body)).length, JSON.stringify(body)).toBeGreaterThan(0);
  });
});

function setup(existing: any = null) {
  const prisma: any = {
    jobPreference: {
      findUnique: vi.fn().mockResolvedValue(existing),
      upsert: vi.fn().mockImplementation(async (a: any) => ({ ...(existing ?? {}), ...a.update })),
    },
  };
  return { svc: new UsersService(prisma, {} as any), prisma };
}

describe('UsersService preferences', () => {
  it('returns empty lists when nothing is saved', async () => {
    const { svc } = setup();
    expect(await svc.getJobPreferences('u1')).toMatchObject({ roles: [], workModes: [], excludeKeywords: [], salaryMin: null });
  });
  it('only changes the fields that are sent', async () => {
    const { svc, prisma } = setup({ keywords: ['Designer'], remoteOnly: true });
    await svc.updateJobPreferences('u1', { excludeKeywords: ['unpaid', ' unpaid ', ''] });
    expect(prisma.jobPreference.upsert.mock.calls[0][0].update).toEqual({ excludeKeywords: ['unpaid'] });
  });
  it('keeps remote-only in sync with work modes', async () => {
    const { svc, prisma } = setup();
    await svc.updateJobPreferences('u1', { workModes: ['remote'] });
    expect(prisma.jobPreference.upsert.mock.calls[0][0].update.remoteOnly).toBe(true);
    await svc.updateJobPreferences('u1', { workModes: ['remote', 'hybrid'] });
    expect(prisma.jobPreference.upsert.mock.calls[1][0].update.remoteOnly).toBe(false);
  });
});

describe('UsersService search targeting', () => {
  it('defaults the new fields when nothing is saved', async () => {
    const { svc } = setup();
    expect(await svc.getJobPreferences('u1')).toMatchObject({
      experienceLevels: [], maxYearsRequired: null, graduationYears: [], postedWithin: 'month', searchAllCombinations: true, sendLevelFilter: true,
    });
  });
  it('stores the new fields, de-duplicating and sorting the graduation years', async () => {
    const { svc, prisma } = setup();
    const view = await svc.updateJobPreferences('u1', {
      experienceLevels: ['entry', 'entry', 'associate'], maxYearsRequired: 1, graduationYears: [2026, 2025, 2026], postedWithin: 'day',
      searchAllCombinations: false, sendLevelFilter: false,
    });
    expect(prisma.jobPreference.upsert.mock.calls[0][0].update).toEqual({
      experienceLevels: ['entry', 'associate'], experienceLevel: 'Entry', maxYearsRequired: 1, graduationYears: [2025, 2026], postedWithin: 'day',
      searchAllCombinations: false, sendLevelFilter: false,
    });
    expect(view).toMatchObject({ experienceLevels: ['entry', 'associate'], graduationYears: [2025, 2026], maxYearsRequired: 1, postedWithin: 'day' });
  });
  it('null clears the years limit; an empty level list clears the legacy fallback too', async () => {
    const { svc, prisma } = setup({ maxYearsRequired: 2, experienceLevel: 'Mid' });
    await svc.updateJobPreferences('u1', { maxYearsRequired: null, experienceLevels: [] });
    expect(prisma.jobPreference.upsert.mock.calls[0][0].update).toMatchObject({ maxYearsRequired: null, experienceLevels: [], experienceLevel: '' });
  });
});
