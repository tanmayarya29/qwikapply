import { describe, expect, it, vi } from 'vitest';
import { SubmitGateService } from './submit-gate.service';

const build = (settings: any) => {
  const parking: any = {
    parkSiteNotAllowed: vi.fn(async () => new Error('site')),
    parkForApproval: vi.fn(async () => new Error('approval')),
    parkDryRun: vi.fn(async () => new Error('dry')),
  };
  const prisma: any = { autopilotSettings: { findUnique: vi.fn(async () => settings) }, application: { findUnique: vi.fn(async () => null) }, inboxItem: { findFirst: vi.fn(async () => null) } };
  return { gate: new SubmitGateService(prisma, parking), parking };
};
const app: any = { id: 'a1', userId: 'u1', matchScore: 95, matchSource: 'ai', job: { title: 'SWE', url: 'https://x.example/1', platform: 'generic', company: { name: 'Acme' } } };
const auto = { mode: 'full_auto', dryRun: false, autoApplyThreshold: 85 };

describe('SubmitGateService: sites', () => {
  it('fully automatic still sends only on sites whose terms were read', async () => {
    const { gate, parking } = build(auto);
    await gate.assertMaySubmit(app, { site: 'https://jobs.lever.co/acme/1/apply', userInitiated: false });
    expect(parking.parkSiteNotAllowed).not.toHaveBeenCalled();
    for (const site of ['https://jobs.smartrecruiters.com/acme/1', 'https://careers.acme.example/apply', 'https://jobs.lever.co.evil.example/1', 'unknown']) {
      await expect(gate.assertMaySubmit(app, { site, userInitiated: false })).rejects.toThrow('site');
    }
  });
  it('pressing Apply yourself does not open other sites', async () => {
    await expect(build(auto).gate.assertMaySubmit(app, { site: 'https://careers.acme.example/apply', userInitiated: true })).rejects.toThrow('site');
  });
});
