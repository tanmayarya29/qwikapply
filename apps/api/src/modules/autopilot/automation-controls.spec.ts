import 'reflect-metadata';
import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { BadRequestException } from '@nestjs/common';
import { UpdateAutopilotDto } from './dto/autopilot.dto';
import { AutopilotService } from './autopilot.service';
import { applyConcurrency, changedControlKeys, controlLimits, resolveControls } from './automation-controls';
import { vi } from 'vitest';

const check = (body: object) => validateSync(plainToInstance(UpdateAutopilotDto, body), { whitelist: true, forbidNonWhitelisted: true });

describe('UpdateAutopilotDto controls', () => {
  it('accepts every control at its range edges (admin ceilings included)', () => {
    expect(check({ linkedinOnlyMatching: false, linkedinDailyCap: 1000, linkedinMinGapSeconds: 3600, serverApplyEnabled: false, serverParallel: 10 })).toHaveLength(0);
    expect(check({ linkedinDailyCap: 1, linkedinMinGapSeconds: 120, serverParallel: 1 })).toHaveLength(0);
  });
  it.each([
    ['linkedinDailyCap', 0], ['linkedinDailyCap', 1001], ['linkedinMinGapSeconds', 119], ['linkedinMinGapSeconds', 3601],
    ['serverParallel', 0], ['serverParallel', 11], ['serverParallel', 2.5],
  ])('rejects %s=%s', (key, value) => {
    expect(check({ [key]: value })).not.toHaveLength(0);
  });
  it('cannot switch Easy Apply on here: that needs the warning to be accepted', () => {
    expect(check({ linkedinApplyEnabled: true })).not.toHaveLength(0);
  });
  it('rejects non-boolean toggles', () => {
    expect(check({ linkedinOnlyMatching: 'yes' })).not.toHaveLength(0);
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
  const plans: any = { isAdmin: vi.fn(async () => !!opts.admin), limits: vi.fn(async () => ({ maxDailyApplications: 50 })), clampDailyCap: vi.fn(async (_u: string, n: number) => Math.min(n, 50)) };
  const audit: any = { record: vi.fn(async () => undefined) };
  return { s: new AutopilotService(prisma, plans, audit), prisma, audit };
}

describe('AutopilotService controls', () => {
  it('rejects values above a normal user\'s ceiling with 400 and a clear message (no clamping)', async () => {
    const { s, prisma } = svc();
    const err = await s.update('u1', { serverParallel: 7, linkedinDailyCap: 1001 }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    const msg = JSON.stringify(err.getResponse());
    expect(msg).toContain('between 1 and 5');
    expect(msg).toContain('between 1 and 1000');
    expect(prisma.autopilotSettings.upsert).not.toHaveBeenCalled();
  });
  it('says what the daily limit is instead of saving a smaller number', async () => {
    const { s, prisma } = svc();
    const err = await s.update('u1', { dailyCap: 80 }).catch((e) => e);
    expect(err).toBeInstanceOf(BadRequestException);
    expect(JSON.stringify(err.getResponse())).toContain('Your limit is 50 applications a day');
    expect(prisma.autopilotSettings.upsert).not.toHaveBeenCalled();
    expect(await s.update('u1', { dailyCap: 20 })).toMatchObject({ dailyCap: 20, limits: { dailyCap: { min: 0, max: 50 } } });
  });
  it('admins get more parallel server runs, and Easy Apply supports up to 1000 a day', async () => {
    const { s } = svc({ admin: true });
    expect(await s.update('u1', { serverParallel: 10 })).toMatchObject({ serverParallel: 10 });
    await expect(s.update('u1', { linkedinDailyCap: 1001 })).rejects.toBeInstanceOf(BadRequestException);
    expect((await s.getWithLimits('u1')).limits).toMatchObject({ serverParallel: { max: 10 }, linkedinDailyCap: { min: 1, max: 1000 } });
  });
  it('audits the changed control keys only', async () => {
    const { s, audit } = svc({ before: { linkedinDailyCap: 15, serverParallel: 2 } });
    await s.update('u1', { linkedinDailyCap: 15, serverParallel: 3, dailyCap: 5 });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ userId: 'u1', action: 'autopilot.controls_changed', meta: { keys: ['serverParallel'] } }));
  });
  it('does not audit unrelated changes or unchanged controls', async () => {
    const { s, audit } = svc({ before: { serverParallel: 3 } });
    await s.update('u1', { dailyCap: 5 });
    await s.update('u1', { serverParallel: 3 });
    expect(audit.record).not.toHaveBeenCalled();
  });
});

describe('resolveControls', () => {
  it('falls back to the defaults', () => {
    expect(resolveControls(null, {} as any)).toEqual({
      linkedinOnlyMatching: true, linkedinDailyCap: 10, linkedinMinGapSeconds: 240, serverApplyEnabled: true, serverParallel: 2,
    });
  });
  it('clamps stored values; serverParallel never exceeds the worker concurrency', () => {
    expect(resolveControls({ serverParallel: 5, linkedinDailyCap: 1500 }, {} as any)).toMatchObject({ serverParallel: 4, linkedinDailyCap: 1000 });
    expect(resolveControls({ serverParallel: 5 }, { APPLY_CONCURRENCY: '1' } as any).serverParallel).toBe(1);
  });
  it('helpers', () => {
    expect(applyConcurrency({} as any)).toBe(4);
    expect(applyConcurrency({ APPLY_CONCURRENCY: '6' } as any)).toBe(6);
    expect(controlLimits(false).serverParallel).toEqual({ min: 1, max: 5 });
    expect(changedControlKeys({ linkedinDailyCap: 10 }, { linkedinDailyCap: 10, serverParallel: 4 })).toEqual(['serverParallel']);
  });
});
