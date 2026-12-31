import { Injectable } from '@nestjs/common';
import { AppStatus } from '../applications/statuses';
import { isWithinActiveWindow, nextWindowStart, type PolicySettings } from '../autopilot/autopilot-policy';
import { AutopilotService } from '../autopilot/autopilot.service';
import { PrismaService } from '../prisma/prisma.service';
import { AGENTS, type AgentKey } from './agent-pauses';
import type { AgentStatusDto } from './dto/team.dto';

const DAY = 86_400_000;
/** The scheduled job whose last run stands for each agent. */
const RUNS: Record<AgentKey, string> = {
  finder: 'matching-hourly',
  applier: 'autopilot-tick',
  referrals: 'recruiter-emails-auto',
  linkedin: 'outreach-daily',
  mail: 'job-alert-emails',
};

const n = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;
function names(companies: string[]): string {
  const all = [...new Set(companies)];
  return all.length > 4 ? `${all.slice(0, 4).join(', ')} and ${all.length - 4} more` : all.join(', ');
}

type Report = Pick<AgentStatusDto, 'working' | 'doing' | 'did' | 'needs'>;
type Settings = Awaited<ReturnType<AutopilotService['get']>>;

/** What each agent did, is doing and needs, read from the records its work already leaves. */
@Injectable()
export class TeamService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly autopilot: AutopilotService,
  ) {}

  async list(userId: string, now = new Date()): Promise<AgentStatusDto[]> {
    const settings = await this.autopilot.get(userId);
    const since = new Date(now.getTime() - DAY);
    const [runs, ...reports] = await Promise.all([
      this.prisma.scheduledJob.findMany({ where: { name: { in: Object.values(RUNS) } } }),
      this.finder(userId, since),
      this.applier(userId, since, settings, now),
      this.referrals(userId, since),
      this.linkedin(userId, since, settings),
      this.mail(userId, since),
    ]);
    return AGENTS.map((key, i) => {
      const run = runs.find((r) => r.name === RUNS[key]);
      const paused = key === 'applier' ? settings.paused : settings.pausedAgents.includes(key);
      const report = reports[i];
      return {
        key,
        paused,
        ...report,
        ...(paused ? { doing: 'Paused. It does nothing until you turn it back on.' } : {}),
        lastRunAt: run?.finishedAt ?? run?.startedAt ?? null,
        failed: run?.ok === false,
      };
    });
  }

  async setPaused(userId: string, key: AgentKey, paused: boolean): Promise<AgentStatusDto> {
    if (key === 'applier') {
      await (paused ? this.autopilot.pause(userId) : this.autopilot.resume(userId));
    } else {
      const { pausedAgents } = await this.autopilot.get(userId);
      const rest = pausedAgents.filter((k) => k !== key);
      await this.prisma.autopilotSettings.update({ where: { userId }, data: { pausedAgents: paused ? [...rest, key] : rest } });
    }
    return (await this.list(userId)).find((a) => a.key === key)!;
  }

  private async finder(userId: string, since: Date): Promise<Report> {
    const [matched, scoring, resume] = await Promise.all([
      this.prisma.application.count({ where: { userId, archivedAt: null, createdAt: { gte: since } } }),
      this.prisma.application.count({ where: { userId, status: AppStatus.MATCHED, archivedAt: null, job: { isActive: true }, matchSource: { not: 'ai' } } }),
      this.prisma.resume.count({ where: { userId, type: 'master' } }),
    ]);
    return {
      working: false,
      doing: !resume ? 'Waiting for your resume.' : scoring ? `${n(scoring, 'job')} wait for a score from AI.` : 'Checks for new jobs every hour.',
      did: matched ? [`Found ${n(matched, 'job')} that ${matched === 1 ? 'fits' : 'fit'} you`] : [],
      needs: resume ? [] : [{ text: 'Upload your resume', link: '/profile' }],
    };
  }

  private async applier(userId: string, since: Date, settings: Settings, now: Date): Promise<Report> {
    const [running, sent, waiting, ready] = await Promise.all([
      this.prisma.application.findMany({ where: { userId, status: AppStatus.APPLYING }, take: 5, select: { job: { select: { company: { select: { name: true } } } } } }),
      this.prisma.application.findMany({ where: { userId, archivedAt: null, appliedAt: { gte: since } }, orderBy: { appliedAt: 'desc' }, select: { job: { select: { company: { select: { name: true } } } } } }),
      this.prisma.inboxItem.findMany({ where: { userId, status: 'open', kind: { in: ['question', 'login', 'captcha', 'approval'] }, applicationId: { not: null } }, distinct: ['applicationId'], select: { id: true } }),
      this.prisma.application.count({ where: { userId, status: { in: [AppStatus.MATCHED, AppStatus.QUEUED] }, matchSource: 'ai', matchScore: { gte: settings.autoApplyThreshold }, archivedAt: null, job: { isActive: true } } }),
    ]);
    const policy = settings as unknown as PolicySettings;
    const open = isWithinActiveWindow(policy, now);
    const at = open ? null : nextWindowStart(policy, now).toLocaleString('en-GB', { weekday: 'long', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: settings.timezone });
    const rest = running.length
      ? `Filling a form for ${names(running.map((a) => a.job.company.name))}.`
      : at
        ? `Outside your hours. Starts again ${at}.`
        : ready
          ? 'Working through your best matches.'
          : 'Waiting for jobs that score high enough.';
    return {
      working: running.length > 0,
      doing: rest,
      did: sent.length ? [`Applied to ${n(sent.length, 'job')}: ${names(sent.map((a) => a.job.company.name))}`] : [],
      needs: waiting.length ? [{ text: `${n(waiting.length, 'application')} ${waiting.length === 1 ? 'waits' : 'wait'} for you`, link: '/inbox' }] : [],
    };
  }

  private async referrals(userId: string, since: Date): Promise<Report> {
    const [mailbox, settings, sent, next, listening] = await Promise.all([
      this.prisma.gmailConfig.count({ where: { userId, status: 'active' } }),
      this.prisma.recruiterEmailSettings.findUnique({ where: { userId }, select: { enabled: true, autoSend: true } }),
      this.prisma.recruiterEmailSend.findMany({
        where: { state: 'sent', createdAt: { gte: since }, recruiterEmail: { userId } },
        orderBy: { createdAt: 'desc' },
        select: { recruiterEmail: { select: { application: { select: { job: { select: { company: { select: { name: true } } } } } } } } },
      }),
      this.prisma.recruiterEmail.count({ where: { userId, status: 'approved' } }),
      this.prisma.recruiterEmail.count({ where: { userId, status: 'active' } }),
    ]);
    const on = !!settings?.enabled && settings.autoSend;
    return {
      working: false,
      doing: next
        ? `${n(next, 'email')} ${next === 1 ? 'goes' : 'go'} out soon.`
        : listening
          ? `Waiting for answers to ${n(listening, 'email')}, and follows up if none come.`
          : on
            ? 'Looks for jobs that publish a hiring address.'
            : 'Drafts emails. Nothing goes out without you.',
      did: sent.length ? [`Sent ${n(sent.length, 'email')}: ${names(sent.map((s) => s.recruiterEmail.application.job.company.name))}`] : [],
      needs: !mailbox ? [{ text: 'Connect Gmail', link: '/connections#email' }] : on ? [] : [{ text: 'Turn on automatic emails', link: '/outreach?show=emails' }],
    };
  }

  private async linkedin(userId: string, since: Date, settings: Settings): Promise<Report> {
    const [drafts, sent, filled, extension, people] = await Promise.all([
      this.prisma.outreachMessage.count({ where: { userId, status: 'draft', application: { archivedAt: null } } }),
      this.prisma.outreachMessage.count({ where: { userId, sentAt: { gte: since } } }),
      this.prisma.application.count({ where: { userId, easyApplyStartedAt: { gte: since } } }),
      this.prisma.extensionDevice.count({ where: { userId, revokedAt: null } }),
      this.prisma.linkedInConnection.count({ where: { userId } }),
    ]);
    const needs = [
      ...(drafts ? [{ text: `Send ${n(drafts, 'message')} on LinkedIn`, link: '/outreach' }] : []),
      ...(extension ? [] : [{ text: 'Add the browser extension', link: '/connections#extension' }]),
      ...(people ? [] : [{ text: 'Upload your LinkedIn connections', link: '/connections' }]),
    ];
    return {
      working: false,
      doing: settings.linkedinReachAt ? `Sends a few connection requests and referral messages a day while Chrome is open${settings.linkedinAutoAt ? ', and applies with Easy Apply' : ''}.` : settings.linkedinAutoAt ? 'Writes messages every morning, and applies with Easy Apply while Chrome is open.' : settings.linkedinApplyEnabled ? 'Writes messages every morning, and fills Easy Apply forms you open.' : 'Writes messages every morning. You press Send.',
      did: [...(sent ? [`You sent ${n(sent, 'message')} it wrote`] : []), ...(filled ? [`Filled ${n(filled, 'Easy Apply form')}`] : [])],
      needs,
    };
  }

  private async mail(userId: string, since: Date): Promise<Report> {
    const [mailbox, leads, replies] = await Promise.all([
      this.prisma.gmailConfig.count({ where: { userId, status: 'active' } }),
      this.prisma.jobLead.count({ where: { userId, createdAt: { gte: since } } }),
      this.prisma.recruiterEmail.count({ where: { userId, status: 'replied', updatedAt: { gte: since } } }),
    ]);
    return {
      working: false,
      doing: mailbox ? 'Reads job alerts and answers to your emails every hour.' : 'Waiting for your Gmail.',
      did: [...(replies ? [`Found ${n(replies, 'answer')} from hiring teams`] : []), ...(leads ? [`Took ${n(leads, 'job')} out of your alert emails`] : [])],
      needs: mailbox ? [] : [{ text: 'Connect Gmail', link: '/connections#email' }],
    };
  }
}
