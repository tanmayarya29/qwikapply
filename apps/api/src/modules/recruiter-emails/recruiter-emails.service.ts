import { BadRequestException, ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { pickResumeFile } from '../automation/ats-runner.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import { GmailService } from '../gmail/gmail.service';
import { OutreachService } from '../outreach/outreach.service';
import { PrismaService } from '../prisma/prisma.service';
import { publishedAddresses } from './addresses';
import type { UpdateRecruiterEmailDto, UpdateRecruiterEmailSettingsDto } from './dto/recruiter-email.dto';
import { draftEmail, OPT_OUT, type Purpose } from './email-text';
import { DAY, isLive, isPersonalAddress, isTestAddress, OVER_STATUSES, RECONTACT_DAYS } from './rules';

const DEFAULT_CAP = 5;
const WITH_JOB = {
  application: { select: { status: true, archivedAt: true, resumeId: true, job: { select: { title: true, url: true, isActive: true, company: { select: { name: true } } } } } },
} as const;

/**
 * Emails to recruiters from the user's own mailbox. The user reads and approves every word, follow-ups included, before
 * the first one goes out, unless they turned automatic emails on (RecruiterEmailAutopilot). Sending is in
 * RecruiterEmailSender.
 */
@Injectable()
export class RecruiterEmailsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly gmail: GmailService,
    private readonly outreach: OutreachService,
    private readonly config: ConfigService,
    private readonly audit: AuditService,
  ) {}

  async settings(userId: string) {
    const [row, sender] = await Promise.all([this.prisma.recruiterEmailSettings.findUnique({ where: { userId } }), this.gmail.sender(userId)]);
    return {
      enabled: row?.enabled ?? false,
      dailyCap: row?.dailyCap ?? DEFAULT_CAP,
      autoSend: !!row?.enabled && row.autoSend,
      mailbox: sender.email,
      canSend: sender.canSend,
      testOnly: !isLive(this.config, row?.realSendingAt),
    };
  }

  async updateSettings(userId: string, dto: UpdateRecruiterEmailSettingsDto) {
    const before = await this.prisma.recruiterEmailSettings.findUnique({ where: { userId } });
    const turnsOn = dto.autoSend === true && !before?.autoSend;
    if ((dto.enabled || turnsOn) && !(await this.gmail.sender(userId)).canSend) throw new BadRequestException('Allow sending from your Gmail account first');
    if (turnsOn && !(dto.enabled ?? before?.enabled)) throw new BadRequestException('Turn on emails to recruiters first');
    const data = {
      ...dto,
      ...(dto.enabled === false ? { autoSend: false } : {}),
      ...(turnsOn && !before?.realSendingAt ? { realSendingAt: new Date() } : {}),
    };
    await this.prisma.recruiterEmailSettings.upsert({ where: { userId }, create: { userId, ...data }, update: data });
    const turnsOff = !!before?.autoSend && data.autoSend === false;
    if (turnsOn || turnsOff) await this.audit.record({ userId, actor: userId, action: turnsOn ? AuditAction.AutoEmailsOn : AuditAction.AutoEmailsOff });
    if (turnsOff) {
      // What was about to go out becomes a draft for the user to decide on.
      await this.prisma.recruiterEmail.updateMany({ where: { userId, status: 'approved', auto: true }, data: { status: 'draft', approvedAt: null, nextSendAt: null } });
    }
    if (dto.enabled === false) {
      // Turning it back on later must not release anything that was waiting.
      await this.prisma.recruiterEmail.updateMany({ where: { userId, status: 'approved' }, data: { status: 'draft', approvedAt: null } });
      await this.prisma.recruiterEmail.updateMany({ where: { userId, status: 'active' }, data: { status: 'stopped', stopReason: 'by_you', nextSendAt: null } });
    }
    return this.settings(userId);
  }

  async list(userId: string, applicationId?: string) {
    const rows = await this.prisma.recruiterEmail.findMany({
      where: { userId, ...(applicationId ? { applicationId } : {}) },
      orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
      take: 100,
      include: WITH_JOB,
    });
    return rows.map(shape);
  }

  async addresses(userId: string, applicationId: string) {
    const app = await this.prisma.application.findFirst({ where: { id: applicationId, userId }, select: { job: { select: { description: true } } } });
    if (!app) throw new NotFoundException('Application not found');
    return publishedAddresses(app.job.description);
  }

  /** Writes the draft, or returns the one already written to this address about this job. */
  async create(userId: string, applicationId: string, address: string, purpose: Purpose) {
    const toEmail = address.trim().toLowerCase();
    const facts = await this.outreach.factsFor(userId, applicationId);
    const published = (await this.addresses(userId, applicationId)).some((a) => a.email === toEmail);
    const onSite = !published && !!(await this.prisma.application.findFirst({ where: { id: applicationId, userId, job: { company: { hiringEmail: toEmail } } }, select: { id: true } }));
    if (!published && isPersonalAddress(toEmail) && !isTestAddress(this.config, toEmail)) {
      throw new BadRequestException('Use a work address. This looks like a personal one');
    }
    if (/^(no-?reply|do-?not-?reply|mailer-daemon|postmaster)@/.test(toEmail)) throw new BadRequestException('Nobody reads that address');
    const row = await this.prisma.recruiterEmail.upsert({
      where: { applicationId_toEmail: { applicationId, toEmail } },
      create: { userId, applicationId, toEmail, purpose, addressSource: published ? 'posting' : onSite ? 'site' : 'user', ...draftEmail(purpose, facts) },
      update: {},
      include: WITH_JOB,
    });
    return shape(row);
  }

  async update(userId: string, id: string, dto: UpdateRecruiterEmailDto) {
    await this.own(userId, id);
    const { count } = await this.prisma.recruiterEmail.updateMany({ where: { id, userId, status: 'draft' }, data: dto });
    if (!count) throw new ConflictException('Only a draft can be changed');
    return this.one(userId, id);
  }

  approve(userId: string, id: string) {
    return this.release(userId, id, { auto: false, sendAt: new Date() });
  }

  /** Every check before an email may go out, whoever decided to send it. */
  async release(userId: string, id: string, { auto, sendAt }: { auto: boolean; sendAt: Date }) {
    const row = await this.own(userId, id);
    const settings = await this.settings(userId);
    if (!settings.enabled) throw new BadRequestException('Turn on emails to recruiters in Settings first');
    if (!settings.canSend) throw new BadRequestException('Allow sending from your Gmail account first');
    if (settings.testOnly && !isTestAddress(this.config, row.toEmail)) throw new BadRequestException('Emails to recruiters are still being tested, so this can’t be sent yet');
    if (!row.application.job.isActive) throw new BadRequestException('This job is closed');
    if (row.application.archivedAt || OVER_STATUSES.includes(row.application.status)) throw new BadRequestException('This application is over');
    if (await this.prisma.recruiterEmailBlock.findUnique({ where: { userId_email: { userId, email: row.toEmail } } })) {
      throw new BadRequestException('This person asked you not to write, or the address doesn’t work');
    }
    if (await this.recentlyWritten(userId, row)) throw new BadRequestException(`You wrote to this address about another job in the last ${RECONTACT_DAYS} days`);
    if (row.attachResume && !(await this.hasResumeFile(userId, row.application.resumeId))) {
      throw new BadRequestException('There is no resume file to attach. Upload one, or send without it');
    }
    const started = row.sentCount > 0;
    const { count } = await this.prisma.recruiterEmail.updateMany({
      // An email that may already have gone out is never tried again.
      where: { id, userId, OR: [{ status: 'draft' }, { status: 'failed', error: 'refused' }] },
      data: { status: started ? 'active' : 'approved', auto, approvedAt: new Date(), nextSendAt: sendAt, error: null, stopReason: null },
    });
    if (!count) throw new ConflictException('This email was already approved or stopped');
    return this.one(userId, id);
  }

  /** Before the first email goes out this puts the draft back; after it, no follow-up is sent. */
  async stop(userId: string, id: string) {
    await this.own(userId, id);
    const undone = await this.prisma.recruiterEmail.updateMany({ where: { id, userId, status: 'approved' }, data: { status: 'draft', approvedAt: null, nextSendAt: null } });
    if (!undone.count) {
      await this.prisma.recruiterEmail.updateMany({ where: { id, userId, status: 'active' }, data: { status: 'stopped', stopReason: 'by_you', nextSendAt: null } });
    }
    return this.one(userId, id);
  }

  async discard(userId: string, id: string): Promise<void> {
    const { applicationId } = await this.own(userId, id);
    const { count } = await this.prisma.recruiterEmail.deleteMany({
      where: { id, userId, sentCount: 0, OR: [{ status: 'draft' }, { status: 'failed', error: 'refused' }] },
    });
    if (!count) throw new ConflictException('Only a draft can be deleted');
    await this.prisma.application.updateMany({ where: { id: applicationId, userId }, data: { recruiterEmailSkippedAt: new Date() } });
  }

  /** Another conversation with this address that is waiting to start or was active recently. */
  async recentlyWritten(userId: string, row: { id: string; toEmail: string }): Promise<boolean> {
    const other = await this.prisma.recruiterEmail.findFirst({
      where: {
        userId,
        toEmail: row.toEmail,
        id: { not: row.id },
        OR: [{ status: 'approved' }, { status: 'failed', error: 'unsure' }, { lastSentAt: { gte: new Date(Date.now() - RECONTACT_DAYS * DAY) } }],
      },
      select: { id: true },
    });
    return !!other;
  }

  private async hasResumeFile(userId: string, resumeId: string | null): Promise<boolean> {
    const [own, masters] = await Promise.all([
      resumeId ? this.prisma.resume.findFirst({ where: { id: resumeId, userId } }) : null,
      this.prisma.resume.findMany({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, take: 5 }),
    ]);
    return !!pickResumeFile(own, masters).fileKey;
  }

  private async own(userId: string, id: string) {
    const row = await this.prisma.recruiterEmail.findFirst({ where: { id, userId }, include: WITH_JOB });
    if (!row) throw new NotFoundException('Email not found');
    return row;
  }

  private async one(userId: string, id: string) {
    return shape(await this.own(userId, id));
  }
}

function shape(row: any) {
  const { application, id, applicationId, purpose, toEmail, addressSource, subject, body, followUps, attachResume, auto, status, stopReason, error, sentCount, lastSentAt, nextSendAt, createdAt } = row;
  return {
    id, applicationId, purpose, toEmail, addressSource, subject, body, followUps, attachResume, auto, status,
    stopReason: stopReason ?? null, error: error ?? null, sentCount, lastSentAt, nextSendAt, createdAt,
    optOut: OPT_OUT,
    job: { title: application.job.title, url: application.job.url, company: application.job.company.name },
  };
}
