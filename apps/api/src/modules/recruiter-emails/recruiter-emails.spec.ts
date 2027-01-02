import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MailNotSentError } from '../gmail/gmail.service';
import { publishedAddresses } from './addresses';
import { asksToStop, draftEmail, newText, OPT_OUT, withOptOut } from './email-text';
import { RecruiterEmailSender } from './recruiter-email-sender';
import { RecruiterEmailsService } from './recruiter-emails.service';
import { HOLD_MINUTES, RecruiterEmailAutopilot } from './recruiter-email-autopilot';
import { isLive, isStrictPlace, isWorkingTime } from './rules';

const DAY = 86_400_000;
const NOW = new Date('2026-12-02T11:00:00Z'); // a Wednesday
const TO = 'jobs@acme.example';

describe('addresses in a posting', () => {
  it('finds hiring addresses with their sentence', () => {
    expect(publishedAddresses('We build tools. Send your CV to Jobs@Acme.example. Thanks!')).toEqual([{ email: TO, context: 'Send your CV to Jobs@Acme.example.' }]);
  });
  it('does not take the next sentence into the address', () => {
    expect(publishedAddresses('Send your CV to jobs@acme.example.Culture matters here.').map((a) => a.email)).toEqual([TO]);
    expect(publishedAddresses('Send your CV to jobs@acme.co.in today').map((a) => a.email)).toEqual(['jobs@acme.co.in']);
  });
  it('leaves out addresses meant for something else', () => {
    const text = `Need adjustments? For accommodation requests write to people@acme.example. Contact privacy@acme.example about your data.
      Beware of scams: we only email from talent@acme.example. No agencies: agency@acme.example`;
    expect(publishedAddresses(text)).toEqual([]);
  });
});

describe('email text', () => {
  const facts = { name: 'Asha Rao', jobTitle: 'Backend Engineer', company: 'Acme', jobUrl: 'https://example.com/job', sharedSkills: ['Go'], applied: true };
  it('says only what is known, and every message offers a way out', () => {
    const d = draftEmail('referral', facts);
    expect(d.subject).toBe('Backend Engineer role at Acme');
    expect(d.body).toContain('I’ve applied for the Backend Engineer role at Acme. I have worked with Go');
    expect(d.followUps).toHaveLength(2);
    expect(draftEmail('interest', { ...facts, name: null, sharedSkills: [], applied: false }).body).not.toMatch(/null|undefined|worked with|applied/);
    expect(withOptOut('Hi')).toBe(`Hi\n\n${OPT_OUT}`);
  });
  it('reads a request to stop in the new text only', () => {
    expect(asksToStop('Please stop.')).toBe(true);
    expect(asksToStop('Remove me from your list')).toBe(true);
    expect(asksToStop(`Sounds good, call me.\n\nOn Tue, Dec 1, 2026 Asha <a@b.example>\nwrote:\n> ${OPT_OUT}`)).toBe(false);
    expect(newText('Yes\n-----Original Message-----\nstop')).toBe('Yes');
  });
});

it('follow-ups go out in the user’s working hours', () => {
  expect(isWorkingTime(NOW, 'UTC')).toBe(true);
  expect(isWorkingTime(NOW, 'America/Los_Angeles')).toBe(false); // 3 am
  expect(isWorkingTime(new Date('2026-12-05T11:00:00Z'), 'UTC')).toBe(false); // Saturday
  expect(isWorkingTime(NOW, 'not/a-zone')).toBe(true);
});

/** One stored email behind the few queries the sender makes. */
function world(email: any = {}, env: Record<string, string> = { OUTREACH_EMAIL_TEST_TO: TO }) {
  const row = {
    id: 'e1', userId: 'u1', applicationId: 'a1', toEmail: TO, subject: 'Role', body: 'First', followUps: ['Second', 'Third'], attachResume: false,
    status: 'approved', stopReason: null, error: null, sentCount: 0, nextSendAt: NOW, lastSentAt: null, lastCheckedAt: null, sends: [] as any[],
    application: { status: 'submitted', archivedAt: null, resumeId: null, job: { title: 'Engineer', url: 'https://example.com', isActive: true, company: { name: 'Acme' } } },
    ...email,
  };
  const blocks: any[] = [];
  const statusFits = (w: any) => w.status === undefined || (typeof w.status === 'string' ? w.status === row.status : w.status.in.includes(row.status));
  const prisma: any = {
    recruiterEmailSettings: { findMany: vi.fn(async () => [{ userId: 'u1', dailyCap: 5 }]), findUnique: vi.fn(async () => ({ enabled: true, dailyCap: 5 })), upsert: vi.fn() },
    recruiterEmail: {
      findMany: vi.fn(async () => (['approved', 'active'].includes(row.status) ? [{ ...row, sends: [...row.sends] }] : [])),
      findFirst: vi.fn(async ({ where }: any) => (where.id === row.id ? row : null)),
      update: vi.fn(async ({ data }: any) => Object.assign(row, data)),
      updateMany: vi.fn(async ({ where, data }: any) => {
        const fits = where.OR ? where.OR.some((w: any) => w.status === row.status && (!w.error || w.error === row.error)) : statusFits(where) && (where.sentCount === undefined || where.sentCount === row.sentCount);
        if (fits) Object.assign(row, data);
        return { count: fits ? 1 : 0 };
      }),
    },
    recruiterEmailSend: {
      count: vi.fn(async () => 0),
      create: vi.fn(async ({ data }: any) => { const s = { id: `s${data.step}`, state: 'sending', ...data }; row.sends.push(s); return s; }),
      update: vi.fn(async ({ where, data }: any) => Object.assign(row.sends.find((s: any) => s.id === where.id), data)),
      delete: vi.fn(async ({ where }: any) => { row.sends = row.sends.filter((s: any) => s.id !== where.id); }),
    },
    recruiterEmailBlock: { findUnique: vi.fn(async () => blocks[0] ?? null), upsert: vi.fn(async ({ create }: any) => blocks.push(create)) },
    applicationTimeline: { create: vi.fn() },
    autopilotSettings: { findUnique: vi.fn(async () => ({ timezone: 'UTC' })), findMany: vi.fn(async (): Promise<any[]> => []) },
    $transaction: vi.fn(async (x: any) => (typeof x === 'function' ? x(prisma) : Promise.all(x))),
  };
  const gmail: any = {
    sender: vi.fn(async () => ({ email: 'asha@home.example', canSend: true })),
    sendAsUser: vi.fn(async (_u: string, m: any) => m.messageId),
    answersTo: vi.fn(async () => []),
  };
  const notify = vi.fn(async () => {});
  const config: any = { get: (k: string) => env[k] };
  const sender = new RecruiterEmailSender(prisma, {} as any, gmail, {} as any, { notify } as any, config);
  const audit = { record: vi.fn() };
  return { row, blocks, prisma, gmail, notify, sender, audit, service: new RecruiterEmailsService(prisma, gmail, {} as any, config, audit as any) };
}
const waiting = (o: any = {}) => ({
  status: 'active', sentCount: 1, lastSentAt: new Date(NOW.getTime() - 5 * DAY), nextSendAt: NOW,
  sends: [{ id: 's0', step: 0, messageId: 'm0@x', state: 'sent', createdAt: new Date(NOW.getTime() - 5 * DAY) }], ...o,
});
const answer = (o: any) => ({ from: TO, text: 'Hello', date: NOW, automatic: false, deliveryFailure: false, ...o });

describe('sending', () => {
  beforeEach(() => vi.clearAllMocks());

  it('sends the first email, two follow-ups in the same conversation, then gives up', async () => {
    const w = world();
    expect(await w.sender.runOnce(NOW)).toBe(1);
    expect(w.gmail.sendAsUser.mock.calls[0][1]).toMatchObject({ to: TO, subject: 'Role', text: `First\n\n${OPT_OUT}`, replyingTo: [] });
    expect(w.row).toMatchObject({ status: 'active', sentCount: 1, nextSendAt: new Date(NOW.getTime() + 5 * DAY) });
    expect(await w.sender.runOnce(NOW)).toBe(0); // not due yet
    const second = new Date('2026-12-07T11:00:00Z');
    expect(await w.sender.runOnce(second)).toBe(1);
    expect(w.gmail.sendAsUser.mock.calls[1][1]).toMatchObject({ subject: 'Re: Role', replyingTo: [w.row.sends[0].messageId] });
    const third = new Date('2026-12-14T11:00:00Z');
    expect(await w.sender.runOnce(third)).toBe(1);
    expect(w.row).toMatchObject({ sentCount: 3, status: 'active', nextSendAt: null });
    expect(await w.sender.runOnce(new Date(third.getTime() + 15 * DAY))).toBe(0);
    expect(w.row).toMatchObject({ status: 'stopped', stopReason: 'no_reply' });
    expect(w.gmail.sendAsUser).toHaveBeenCalledTimes(3);
  });
  it.each([
    ['a reply', answer({}), { status: 'replied' }, 0],
    ['a request to stop', answer({ text: 'stop' }), { status: 'stopped', stopReason: 'opted_out' }, 1],
    ['a delivery failure', answer({ deliveryFailure: true, automatic: true, text: OPT_OUT }), { status: 'stopped', stopReason: 'bounced' }, 1],
    ['an automatic reply', answer({ automatic: true }), { status: 'stopped', stopReason: 'auto_reply' }, 0],
  ])('%s ends the follow-ups and tells the user', async (_n, a, expected, blocked) => {
    const w = world(waiting());
    w.gmail.answersTo.mockResolvedValue([a]);
    expect(await w.sender.runOnce(NOW)).toBe(0);
    expect(w.row).toMatchObject(expected);
    expect(w.blocks).toHaveLength(blocked);
    expect(w.notify).toHaveBeenCalledTimes(1);
    expect(w.gmail.sendAsUser).not.toHaveBeenCalled();
  });
  it('sends nothing when the mailbox can’t be read', async () => {
    const w = world(waiting());
    w.gmail.answersTo.mockRejectedValue(new Error('offline'));
    expect(await w.sender.runOnce(NOW)).toBe(0);
    expect(w.gmail.sendAsUser).not.toHaveBeenCalled();
    expect(w.row.status).toBe('active');
  });
  it('holds back at the daily limit, at night, and for addresses outside the test list', async () => {
    const capped = world();
    capped.prisma.recruiterEmailSend.count.mockResolvedValue(5);
    const night = world(waiting());
    const closed = world({}, {});
    expect(await capped.sender.runOnce(NOW)).toBe(0);
    expect(await night.sender.runOnce(new Date('2026-12-02T23:00:00Z'))).toBe(0);
    expect(await closed.sender.runOnce(NOW)).toBe(0);
    for (const w of [capped, night, closed]) expect(w.gmail.sendAsUser).not.toHaveBeenCalled();
  });
  it('stops when the job closes or the application is over', async () => {
    const w = world(waiting());
    w.row.application.job.isActive = false;
    await w.sender.runOnce(NOW);
    expect(w.row).toMatchObject({ status: 'stopped', stopReason: 'job_closed' });
    const v = world(waiting());
    v.row.application.status = 'rejected';
    await v.sender.runOnce(NOW);
    expect(v.row).toMatchObject({ status: 'stopped', stopReason: 'application_over' });
  });
  it('nothing goes to a company the user keeps out, not even a follow-up', async () => {
    for (const [name, toEmail] of [['Globex Inc.', 'hr@agency.example'], ['Agency', 'hr@globex.com']]) {
      const w = world(waiting());
      w.prisma.autopilotSettings.findUnique.mockResolvedValue({ timezone: 'UTC', excludeCompanies: ['globex'] });
      w.row.application.job.company = { name };
      w.row.toEmail = toEmail;
      await w.sender.runOnce(NOW);
      expect(w.row).toMatchObject({ status: 'stopped', stopReason: 'excluded' });
      expect(w.gmail.sendAsUser).not.toHaveBeenCalled();
    }
  });
  it('a refused email can be tried again; an uncertain one never is', async () => {
    const w = world();
    w.gmail.sendAsUser.mockRejectedValueOnce(new MailNotSentError('no'));
    await w.sender.runOnce(NOW);
    expect(w.row).toMatchObject({ status: 'failed', error: 'refused', sends: [] });
    w.prisma.recruiterEmail.findFirst.mockImplementation(async ({ where }: any) => (where.id === 'e1' ? w.row : null));
    expect((await w.service.approve('u1', 'e1')).status).toBe('approved');
    w.gmail.sendAsUser.mockRejectedValueOnce(new Error('connection lost'));
    await w.sender.runOnce(new Date()); // approving uses the real clock
    expect(w.row).toMatchObject({ status: 'failed', error: 'unsure' });
    await expect(w.service.approve('u1', 'e1')).rejects.toThrow('already');
  });
  it('a message recorded before a crash is not sent again', async () => {
    const w = world({ sends: [{ id: 's0', step: 0, messageId: 'm0@x', state: 'sending', createdAt: new Date(NOW.getTime() - 3_600_000) }] });
    expect(await w.sender.runOnce(NOW)).toBe(0);
    expect(w.gmail.sendAsUser).not.toHaveBeenCalled();
    expect(w.row).toMatchObject({ status: 'failed', error: 'unsure' });
  });
  it('a stop pressed while sending holds', async () => {
    const w = world();
    w.gmail.sendAsUser.mockImplementation(async (_u: string, m: any) => { w.row.status = 'stopped'; return m.messageId; });
    await w.sender.runOnce(NOW);
    expect(w.row).toMatchObject({ status: 'stopped', sentCount: 1 });
  });
});

describe('approving', () => {
  it('needs the switch, permission to send, an open job and an address that may receive', async () => {
    const draft = { status: 'draft' };
    const off = world(draft);
    off.prisma.recruiterEmailSettings.findUnique.mockResolvedValue({ enabled: false, dailyCap: 5 });
    await expect(off.service.approve('u1', 'e1')).rejects.toThrow('Settings');
    const readOnly = world(draft);
    readOnly.gmail.sender.mockResolvedValue({ email: 'a@b.example', canSend: false });
    await expect(readOnly.service.approve('u1', 'e1')).rejects.toThrow('Gmail');
    await expect(world(draft, {}).service.approve('u1', 'e1')).rejects.toThrow('tested');
    const over = world(draft);
    over.row.application.job.isActive = false;
    await expect(over.service.approve('u1', 'e1')).rejects.toThrow('closed');
    const blocked = world(draft);
    blocked.blocks.push({});
    await expect(blocked.service.approve('u1', 'e1')).rejects.toThrow('not to write');
    const again = world(draft);
    again.prisma.recruiterEmail.findFirst.mockImplementation(async ({ where }: any) => (where.id === 'e1' ? again.row : { id: 'e2' }));
    await expect(again.service.approve('u1', 'e1')).rejects.toThrow('last 30 days');
    expect((await world(draft).service.approve('u1', 'e1')).status).toBe('approved');
  });
  it('stopping before the first email puts the draft back, afterwards it ends the follow-ups', async () => {
    expect((await world().service.stop('u1', 'e1')).status).toBe('draft');
    expect(await world(waiting()).service.stop('u1', 'e1')).toMatchObject({ status: 'stopped', stopReason: 'by_you' });
  });
});

describe('automatic emails', () => {
  const setting = (o: any = {}) => ({ enabled: true, dailyCap: 5, autoSend: false, realSendingAt: null, ...o });

  it('reaches real people only after the user turned them on, unless the server says otherwise', () => {
    const config = (v?: string): any => ({ get: () => v });
    expect(isLive(config(), null)).toBe(false);
    expect(isLive(config(), NOW)).toBe(true);
    expect(isLive(config('false'), NOW)).toBe(false);
    expect(isLive(config('true'), null)).toBe(true);
  });
  it('turning them on needs a mailbox and is recorded; turning them off takes back what is waiting', async () => {
    const w = world({ auto: true });
    w.prisma.recruiterEmailSettings.findUnique.mockResolvedValue(setting());
    w.gmail.sender.mockResolvedValueOnce({ email: null, canSend: false });
    await expect(w.service.updateSettings('u1', { autoSend: true })).rejects.toThrow('Gmail');
    await w.service.updateSettings('u1', { autoSend: true });
    expect(w.prisma.recruiterEmailSettings.upsert.mock.calls[0][0].update).toMatchObject({ autoSend: true, realSendingAt: expect.any(Date) });
    expect(w.audit.record).toHaveBeenCalledTimes(1);

    w.prisma.recruiterEmailSettings.findUnique.mockResolvedValue(setting({ autoSend: true, realSendingAt: NOW }));
    await w.service.updateSettings('u1', { autoSend: false });
    expect(w.row.status).toBe('draft');
    expect(w.prisma.recruiterEmailSettings.upsert.mock.calls[1][0].update).toEqual({ autoSend: false });
    w.prisma.recruiterEmailSettings.findUnique.mockResolvedValue(setting({ enabled: false }));
    await expect(w.service.updateSettings('u1', { autoSend: true })).rejects.toThrow('first');
  });
  it('waits before sending, and holds while autopilot is paused or it is night', async () => {
    const live = async (o: any, now = NOW, paused = false) => {
      const w = world({ auto: true, ...o }, {});
      w.prisma.recruiterEmailSettings.findMany.mockResolvedValue([{ userId: 'u1', dailyCap: 5, realSendingAt: NOW }]);
      w.prisma.autopilotSettings.findUnique.mockResolvedValue({ timezone: 'UTC', paused });
      return w.sender.runOnce(now);
    };
    expect(await live({ nextSendAt: new Date(NOW.getTime() + 60_000) })).toBe(0);
    expect(await live({}, NOW, true)).toBe(0);
    expect(await live({}, new Date('2026-12-02T23:00:00Z'))).toBe(0);
    expect(await live({})).toBe(1);
  });

  it('sends nothing at all while the referrals agent is paused, even an email the user approved', async () => {
    const w = world({}, {});
    w.prisma.autopilotSettings.findMany.mockImplementation(async ({ where }: any) => (where.pausedAgents.has === 'referrals' ? [{ userId: 'u1' }] : []));
    expect(await w.sender.runOnce(NOW)).toBe(0);
  });

  const job = (id: string, text: string, o: any = {}) => ({ id, job: { description: text, location: 'Bengaluru, India', company: { name: `Co ${id}` }, ...o } });
  function auto(apps: any[], o: { cap?: number; sent?: number; waiting?: number; autopilot?: any; blocked?: string; agentPaused?: boolean } = {}) {
    const prisma: any = {
      recruiterEmailSettings: { findMany: vi.fn(async () => [{ userId: 'u1', dailyCap: o.cap ?? 5 }]) },
      autopilotSettings: { findUnique: vi.fn(async () => ({ timezone: 'UTC', paused: false, excludeCompanies: [], ...o.autopilot })), findMany: vi.fn(async () => (o.agentPaused ? [{ userId: 'u1' }] : [])) },
      recruiterEmailSend: { count: vi.fn(async () => o.sent ?? 0) },
      recruiterEmail: { count: vi.fn(async () => o.waiting ?? 0) },
      application: { findMany: vi.fn(async () => apps) },
      recruiterEmailBlock: { findUnique: vi.fn(async ({ where }: any) => (where.userId_email.email === o.blocked ? {} : null)) },
    };
    const written: string[] = [];
    const emails: any = {
      create: vi.fn(async (_u: string, id: string, to: string) => { written.push(to); return { id }; }),
      release: vi.fn(async () => ({})),
      recentlyWritten: vi.fn(async (_u: string, r: any) => written.includes(r.toEmail)),
    };
    const notify = vi.fn(async () => {});
    const gmail: any = { sender: vi.fn(async () => ({ email: 'a@b.example', canSend: true })) };
    return { prisma, emails, notify, written, run: (now = NOW) => new RecruiterEmailAutopilot(prisma, {} as any, gmail, emails, { notify } as any).runOnce(now) };
  }

  it('writes to published work addresses, one conversation each, and gives time to stop it', async () => {
    const a = auto([
      job('1', 'Send your CV to jobs@one.example.'),
      job('2', 'Write to jobs@one.example.'),
      job('3', 'No address here, only @mentions.'),
      job('4', 'Send your CV to hr.four@gmail.com.'),
      job('5', 'Send your CV to jobs@five.example.', { location: 'Berlin, Germany' }),
      job('6', 'Send your CV to jobs@six.example.'),
      job('7', 'Send your CV to jobs@seven.example.', { company: { name: 'Skip Me' } }),
      job('8', 'Send your CV to jobs@eight.example.'),
    ], { autopilot: { excludeCompanies: ['skip me'] }, blocked: 'jobs@eight.example' });
    expect(await a.run()).toBe(2);
    expect(a.written).toEqual(['jobs@one.example', 'jobs@six.example']);
    expect(a.emails.create.mock.calls[0][3]).toBe('referral');
    expect(a.emails.release).toHaveBeenCalledWith('u1', '1', { auto: true, sendAt: new Date(NOW.getTime() + HOLD_MINUTES * 60_000) });
    expect(a.notify).toHaveBeenCalledTimes(1);
  });
  it('uses the address on the company’s own site when the posting gives none', async () => {
    const site = { company: { name: 'Nine', hiringEmail: 'careers@nine.example' } };
    const a = auto([job('9', 'No address here.', site), job('10', 'Send your CV to jobs@ten.example.', { company: { name: 'Ten', hiringEmail: 'careers@ten.example' } }), job('11', 'None.', { ...site, location: 'Berlin, Germany' })]);
    expect(await a.run()).toBe(2);
    expect(a.written).toEqual(['careers@nine.example', 'jobs@ten.example']);
    expect(a.emails.create.mock.calls.map((c: any) => c[3])).toEqual(['interest', 'referral']);
  });
  it('keeps to the daily limit, counting what was sent and what is waiting', async () => {
    const apps = ['1', '2', '3'].map((n) => job(n, `CV to jobs@n${n}.example`));
    expect(await auto(apps, { cap: 5, sent: 3, waiting: 1 }).run()).toBe(1);
    expect(await auto(apps, { cap: 5, sent: 5 }).run()).toBe(0);
  });
  it('does nothing while autopilot is paused or outside working hours', async () => {
    const apps = [job('1', 'CV to jobs@one.example')];
    expect(await auto(apps, { autopilot: { paused: true } }).run()).toBe(0);
    expect(await auto(apps).run(new Date('2026-12-05T11:00:00Z'))).toBe(0);
  });
  it('knows the places where unasked-for email is risky', () => {
    expect(isStrictPlace('Remote - Germany', 'a@b.com')).toBe(true);
    expect(isStrictPlace('', 'jobs@firma.de')).toBe(true);
    expect(isStrictPlace('Pune, India', 'jobs@acme.com')).toBe(false);
  });
});
