import { describe, expect, it, vi } from 'vitest';
import { usersWhoPaused } from './agent-pauses';
import { TeamService } from './team.service';

function setup(over: Record<string, any> = {}) {
  const settings: any = { userId: 'u1', paused: false, pausedAgents: [], autoApplyThreshold: 80, activeHoursStart: 9, activeHoursEnd: 18, activeDays: [1, 2, 3, 4, 5], timezone: 'Asia/Kolkata', ...over.settings };
  const model = (rows: any[] = [], count = rows.length) => ({ findMany: vi.fn(async () => rows), findUnique: vi.fn(async () => rows[0] ?? null), count: vi.fn(async () => count) });
  const prisma: any = {
    scheduledJob: model(over.runs), application: model(over.apps), resume: model([], over.resumes ?? 1), inboxItem: model(over.inbox), gmailConfig: model([], over.gmail ?? 1),
    recruiterEmailSettings: model(over.emailSettings ?? [{ enabled: true, autoSend: true }]), recruiterEmailSend: model(), recruiterEmail: model(), outreachMessage: model([], over.drafts ?? 0),
    extensionDevice: model([], 1), linkedInConnection: model([], 5), jobLead: model(),
    autopilotSettings: { update: vi.fn(async ({ data }: any) => Object.assign(settings, data)), findMany: vi.fn(async ({ where }: any) => (settings.pausedAgents.includes(where.pausedAgents.has) ? [{ userId: 'u1' }] : [])) },
  };
  const autopilot: any = { get: vi.fn(async () => settings), pause: vi.fn(async () => (settings.paused = true)), resume: vi.fn(async () => (settings.paused = false)) };
  return { svc: new TeamService(prisma, autopilot), prisma, autopilot, settings };
}
const NIGHT = new Date('2026-12-24T19:00:00Z'); // Friday 00:30 in India
const agent = async (s: ReturnType<typeof setup>, key: string, now = NIGHT) => (await s.svc.list('u1', now)).find((a) => a.key === key)!;

describe('the agents page', () => {
  it('says when the applier starts again, in the user’s own time', async () => {
    expect((await agent(setup(), 'applier')).doing).toMatch(/Starts again Friday/);
    expect((await agent(setup(), 'applier', new Date('2026-12-25T06:00:00Z'))).doing).not.toMatch(/Starts again/);
  });

  it('asks only for what is missing', async () => {
    expect((await agent(setup(), 'referrals')).needs).toEqual([]);
    expect((await agent(setup({ gmail: 0 }), 'mail')).needs[0].text).toBe('Connect Gmail');
    expect((await agent(setup({ drafts: 3 }), 'linkedin')).needs[0].text).toBe('Send 3 messages on LinkedIn');
  });

  it('pauses one agent and leaves the others alone', async () => {
    const s = setup();
    expect(await s.svc.setPaused('u1', 'linkedin', true)).toMatchObject({ paused: true });
    await s.svc.setPaused('u1', 'mail', true);
    await s.svc.setPaused('u1', 'linkedin', false);
    expect(s.settings.pausedAgents).toEqual(['mail']);
    expect(await usersWhoPaused(s.prisma, 'mail')).toEqual(new Set(['u1']));
    expect(await usersWhoPaused(s.prisma, 'linkedin')).toEqual(new Set());
    expect(s.settings.paused).toBe(false);
  });

  it('uses autopilot’s own switch for the applier', async () => {
    const s = setup();
    await s.svc.setPaused('u1', 'applier', true);
    expect(s.autopilot.pause).toHaveBeenCalledWith('u1');
    expect((await agent(s, 'applier')).doing).toMatch(/^Paused/);
  });
});
