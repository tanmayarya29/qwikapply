import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
import { UpdateAutopilotDto } from './dto/autopilot.dto';
import { AutopilotService } from './autopilot.service';
import { applyConcurrency, changedControlKeys, controlLimits, linkedinGapWindow, resolveControls } from './automation-controls';
import { vi } from 'vitest';

const check = (body: object) => validateSync(plainToInstance(UpdateAutopilotDto, body), { whitelist: true, forbidNonWhitelisted: true });

describe('UpdateAutopilotDto controls', () => {
  it('accepts every control at its range edges (admin ceilings included)', () => {
    expect(check({ scanMaxPerDay: 12, scanMinGapMinutes: 60, scanMaxPages: 5, scanSearches: 50, linkedinApplyEnabled: false, linkedinDailyCap: 100, linkedinMinGapSeconds: 1800, serverApplyEnabled: false, serverParallel: 10, extensionTabs: 2, scanParallel: 8 })).toHaveLength(0);
    expect(check({ scanMaxPerDay: 1, scanMinGapMinutes: 720, scanMaxPages: 1, scanSearches: 1, linkedinDailyCap: 0, linkedinMinGapSeconds: 120, serverParallel: 1, extensionTabs: 1, scanParallel: 1 })).toHaveLength(0);
  });
  it.each([
    ['scanMaxPerDay', 0], ['scanMaxPerDay', 13], ['scanMinGapMinutes', 59], ['scanMinGapMinutes', 721], ['scanMaxPages', 0], ['scanMaxPages', 6],
    ['scanSearches', 0], ['scanSearches', 51], ['linkedinDailyCap', -1], ['linkedinDailyCap', 101], ['linkedinMinGapSeconds', 119], ['linkedinMinGapSeconds', 1801],
    ['serverParallel', 0], ['serverParallel', 11], ['extensionTabs', 3], ['extensionTabs', 0], ['scanParallel', 0], ['scanParallel', 9], ['scanParallel', 2.5], ['scanMaxPages', 2.5],
  ])('rejects %s=%s', (key, value) => {
    expect(check({ [key]: value })).not.toHaveLength(0);
  });
  it('rejects non-boolean toggles', () => {
    expect(check({ linkedinApplyEnabled: 'yes' })).not.toHaveLength(0);
    expect(check({ serverApplyEnabled: 1 })).not.toHaveLength(0);
  });
});

function svc(opts: { admin?: boolean; before?: any } = {}) {
  const prisma: any = {
    autopilotSettings: {
      upsert: vi.fn(async (a: any) => ({ id: 's', ...a.create, ...a.update })),
      findUnique: vi.fn(async () => opts.before ?? null),
    },
  };
  const plans: any = { isAdmin: vi.fn(async () => !!opts.admin), clampDailyCap: vi.fn(async (_u: string, n: number) => n) };
  const audit: any = { record: vi.fn(async () => undefined) };
  return { s: new AutopilotService(prisma, plans, audit), prisma, audit };
}

describe('AutopilotService controls', () => {
  it('rejects values above a normal user\'s ceiling with 400 and a clear message (no clamping)', async () => {
    const { s, prisma } = svc();
    const err = await s.update('u1', { scanMaxPerDay: 8, serverParallel: 7, linkedinDailyCap: 60 }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    const msg = JSON.stringify(err.getResponse());
    expect(msg).toContain('scanMaxPerDay');
    expect(msg).toContain('between 1 and 6');
    expect(msg).toContain('between 1 and 5');
    expect(msg).toContain('between 0 and 40');
    expect(prisma.autopilotSettings.upsert).not.toHaveBeenCalled();
  });
  it('lets an admin go to the admin ceilings', async () => {
    const { s } = svc({ admin: true });
    const r = await s.update('u1', { scanMaxPerDay: 12, serverParallel: 10, linkedinDailyCap: 100 });
    expect(r).toMatchObject({ scanMaxPerDay: 12, serverParallel: 10, linkedinDailyCap: 100 });
    expect((await s.update('u1', { scanMaxPerDay: 13 as any }).catch((e) => e)).message).toBeTruthy();
  });
  it('GET returns the limits for the caller', async () => {
    const user = await svc().s.getWithLimits('u1');
    expect(user.limits).toMatchObject({ scanMaxPerDay: { min: 1, max: 6 }, scanSearches: { min: 1, max: 20 }, linkedinDailyCap: { min: 0, max: 40 }, serverParallel: { min: 1, max: 5 }, scanMinGapMinutes: { min: 60, max: 720 }, extensionTabs: { min: 1, max: 2 }, scanParallel: { min: 1, max: 5 } });
    const admin = await svc({ admin: true }).s.getWithLimits('u1');
    expect(admin.limits).toMatchObject({ scanSearches: { max: 50 }, scanMaxPerDay: { max: 12 }, linkedinDailyCap: { max: 100 }, serverParallel: { max: 10 }, scanParallel: { max: 8 } });
    expect(user.limits.workerConcurrency).toBeGreaterThanOrEqual(1);
  });
  it('audits the changed control keys only', async () => {
    const { s, audit } = svc({ before: { scanMaxPerDay: 3, linkedinDailyCap: 15, serverParallel: 2 } });
    await s.update('u1', { scanMaxPerDay: 4, linkedinDailyCap: 15, serverParallel: 3, dailyCap: 5 });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', action: 'autopilot.controls_changed', meta: { keys: ['scanMaxPerDay', 'serverParallel'] } }));
  });
  it('does not audit unrelated changes or unchanged controls', async () => {
    const { s, audit } = svc({ before: { scanMaxPerDay: 3 } });
    await s.update('u1', { dailyCap: 5 });
    await s.update('u1', { scanMaxPerDay: 3 });
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('resolveControls', () => {
  it('no row / no values reproduce today\'s behaviour', () => {
    expect(resolveControls(null, {} as any)).toEqual({
      scanMaxPerDay: 3, scanMinGapMinutes: 120, scanMaxPages: 3, scanSearches: 5, linkedinApplyEnabled: true, linkedinDailyCap: 15,
      linkedinMinGapSeconds: 240, serverApplyEnabled: true, serverParallel: 2, extensionTabs: 1, scanParallel: 3,
    });
  });
  it('uses the user values; env caps scans/day and pages; serverParallel never exceeds the worker concurrency', () => {
    const u = { scanMaxPerDay: 6, scanMaxPages: 5, serverParallel: 5, scanMinGapMinutes: 60 };
    expect(resolveControls(u, {} as any)).toMatchObject({ scanMaxPerDay: 6, scanMaxPages: 5, serverParallel: 4, scanMinGapMinutes: 60 });
    expect(resolveControls(null, { EXTENSION_SCAN_MAX_PER_DAY: '5', EXTENSION_SCAN_MAX_PAGES: '99' } as any)).toMatchObject({ scanMaxPerDay: 5, scanMaxPages: 5 });
    expect(resolveControls(u, { EXTENSION_SCAN_MAX_PER_DAY: '2', EXTENSION_SCAN_MAX_PAGES: '2', APPLY_CONCURRENCY: '1' } as any)).toMatchObject({ scanMaxPerDay: 2, scanMaxPages: 2, serverParallel: 1 });
  });
  it('scanParallel defaults to 3 and is clamped to the widest range', () => {
    expect(resolveControls({}, {} as any).scanParallel).toBe(3);
    expect(resolveControls({ scanParallel: 99 }, {} as any).scanParallel).toBe(8);
    expect(resolveControls({ scanParallel: 0 }, {} as any).scanParallel).toBe(1);
  });
  it('env gap applies only as the fallback for users without a stored value', () => {
    expect(resolveControls(null, { EXTENSION_SCAN_MIN_GAP_MINUTES: '90' } as any).scanMinGapMinutes).toBe(90);
    expect(resolveControls({ scanMinGapMinutes: 200 }, { EXTENSION_SCAN_MIN_GAP_MINUTES: '90' } as any).scanMinGapMinutes).toBe(200);
  });
  it('helpers', () => {
    expect(applyConcurrency({} as any)).toBe(4);
    expect(applyConcurrency({ APPLY_CONCURRENCY: '6' } as any)).toBe(6);
    expect(linkedinGapWindow(240)).toEqual({ min: 240, max: 420 });
    expect(controlLimits(false).serverParallel).toEqual({ min: 1, max: 5 });
    expect(changedControlKeys({ scanMaxPages: 3 }, { scanMaxPages: 3, scanSearches: 5, extensionTabs: 2 })).toEqual(['extensionTabs']);
  });
});
