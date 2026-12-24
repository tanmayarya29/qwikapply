import { describe, it, expect, vi } from 'vitest';
import { AutopilotService } from './autopilot.service';

function setup() {
  const prisma: any = { autopilotSettings: { upsert: vi.fn().mockImplementation(async (a: any) => ({ id: 's', ...a.create, ...a.update })) } };
  return { svc: new AutopilotService(prisma), prisma };
}

describe('AutopilotService', () => {
  it('get upserts defaults scoped by user', async () => {
    const { svc, prisma } = setup();
    await svc.get('u1');
    expect(prisma.autopilotSettings.upsert).toHaveBeenCalledWith({ where: { userId: 'u1' }, create: { userId: 'u1' }, update: {} });
  });
  it('update upserts the dto', async () => {
    const { svc, prisma } = setup();
    await svc.update('u1', { dailyCap: 5 });
    const a = prisma.autopilotSettings.upsert.mock.calls[0][0];
    expect(a.where).toEqual({ userId: 'u1' });
    expect(a.update).toEqual({ dailyCap: 5 });
    expect(a.create).toEqual({ userId: 'u1', dailyCap: 5 });
  });
  it('pause and resume set the flag', async () => {
    const { svc, prisma } = setup();
    await svc.pause('u1');
    expect(prisma.autopilotSettings.upsert.mock.calls[0][0].update).toEqual({ paused: true });
    await svc.resume('u1');
    expect(prisma.autopilotSettings.upsert.mock.calls[1][0].update).toEqual({ paused: false });
  });
});
