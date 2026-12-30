import { isExcludedCompany } from '../linkedin-connections/excluded-company';
import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Cron } from '@nestjs/schedule';
import { randomUUID } from 'crypto';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { pickResumeFile, resumeFileName } from '../automation/ats-runner.service';
import { GmailService, MailNotSentError } from '../gmail/gmail.service';
import { NotificationsService } from '../notifications/notifications.service';
import { usersWhoPaused } from '../team/agent-pauses';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { asksToStop, withOptOut } from './email-text';
import { DAY, FOLLOW_UP_DAYS, isWorkingTime, LISTEN_DAYS, mayReceive, OVER_STATUSES } from './rules';

const HOUR = 3_600_000;
const LIVE = ['approved', 'active'];

const WITH_CONTEXT = {
  sends: { orderBy: { step: 'asc' } },
  application: { select: { status: true, archivedAt: true, resumeId: true, job: { select: { title: true, isActive: true, company: { select: { name: true } } } } } },
} as const;

type Limits = { dailyCap: number; realSendingAt: Date | null; working: boolean; paused: boolean; /** The user paused referrals. */ silent: boolean; /** The user paused mail reading. */ deaf: boolean; /** Companies the user keeps out, such as their employer. */ excluded: unknown };
type StopReason = 'opted_out' | 'bounced' | 'auto_reply' | 'no_reply' | 'job_closed' | 'application_over' | 'blocked' | 'excluded';

/**
 * Sends approved emails and their follow-ups, and looks for answers. Before every follow-up the mailbox is read: if it
 * can't be, nothing is sent. Each message is recorded before it goes out, so it can never go out twice.
 */
@Injectable()
export class RecruiterEmailSender {
  private readonly logger = new Logger(RecruiterEmailSender.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly gmail: GmailService,
    private readonly storage: StorageService,
    private readonly notifications: NotificationsService,
    private readonly config: ConfigService,
  ) {}

  @Cron('*/5 * * * *')
  async sendDue(): Promise<number | null> {
    return runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'recruiter-emails', 4 * 60, () => this.runOnce(new Date()));
  }

  async runOnce(now: Date): Promise<number> {
    const on = await this.prisma.recruiterEmailSettings.findMany({ where: { enabled: true }, select: { userId: true, dailyCap: true, realSendingAt: true } });
    const [silent, deaf] = await Promise.all([usersWhoPaused(this.prisma, 'referrals'), usersWhoPaused(this.prisma, 'mail')]);
    let sent = 0;
    for (const { userId, dailyCap, realSendingAt } of on) {
      const [approvedDue, activeDue] = await Promise.all([
        this.prisma.recruiterEmail.findMany({
          where: { userId, status: 'approved', nextSendAt: { lte: now } },
          orderBy: { approvedAt: 'asc' },
          take: 50,
          include: WITH_CONTEXT,
        }),
        this.prisma.recruiterEmail.findMany({
          where: {
            userId,
            status: 'active',
            OR: [
              { nextSendAt: { lte: now } },
              { lastCheckedAt: null },
              { lastCheckedAt: { lte: new Date(now.getTime() - HOUR) } },
            ],
          },
          orderBy: { approvedAt: 'asc' },
          take: 50,
          include: WITH_CONTEXT,
        }),
      ]);
      const seen = new Set<string>();
      const due = [...activeDue, ...approvedDue].filter((e) => (seen.has(e.id) ? false : (seen.add(e.id), true)));
      if (!due.length) continue;
      const autopilot = await this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { timezone: true, paused: true, excludeCompanies: true } });
      const working = isWorkingTime(now, autopilot?.timezone || 'UTC');
      for (const email of due) {
        try {
          if (await this.process(email, { dailyCap, realSendingAt, working, paused: !!autopilot?.paused, silent: silent.has(userId), deaf: deaf.has(userId), excluded: autopilot?.excludeCompanies }, now)) sent++;
        } catch (err: any) {
          this.logger.warn(`Recruiter email ${email.id} was left for later: ${String(err?.message ?? err).slice(0, 160)}`);
        }
      }
    }
    return sent;
  }

  private async process(email: any, { dailyCap, realSendingAt, working, paused, silent, deaf, excluded }: Limits, now: Date): Promise<boolean> {
    const { userId, toEmail, application } = email;
    const step: number = email.sentCount;
    if (email.sends.some((s: any) => s.step === step)) {
      // Recorded but never confirmed: the app stopped while sending. A live attempt is over well within ten minutes.
      if (now.getTime() - email.sends.at(-1).createdAt.getTime() > 10 * 60_000) await this.fail(email, 'unsure');
      return false;
    }
    if (step > 0 && deaf) return false; // a follow-up needs to know that nobody answered
    if (step > 0 && !(await this.stillUnanswered(email, now))) return false; // throws when the mailbox can't be read
    if (await this.prisma.recruiterEmailBlock.findUnique({ where: { userId_email: { userId, email: toEmail } } })) return this.end(email, 'blocked');
    if (isExcludedCompany(excluded, application.job.company.name, toEmail)) return this.end(email, 'excluded');
    if (!application.job.isActive) return this.end(email, 'job_closed');
    if (application.archivedAt || OVER_STATUSES.includes(application.status)) return this.end(email, 'application_over');

    const followUps = email.followUps as string[];
    if (step > followUps.length) {
      if (now.getTime() - email.lastSentAt.getTime() > LISTEN_DAYS * DAY) await this.end(email, 'no_reply');
      return false;
    }
    if (!email.nextSendAt || email.nextSendAt > now) return false;
    if ((step > 0 || email.auto) && !working) return false;
    if (silent) return false;
    if (email.auto && paused) return false; // “Nothing will be sent” is what pausing promises
    if (!mayReceive(this.config, realSendingAt, toEmail)) return false;
    if (!(await this.gmail.sender(userId)).canSend) return false;
    const today = await this.prisma.recruiterEmailSend.count({ where: { recruiterEmail: { userId }, createdAt: { gt: new Date(now.getTime() - DAY) } } });
    if (today >= dailyCap) return false;
    return this.send(email, step, step === 0 ? email.body : followUps[step - 1], now);
  }

  private async send(email: any, step: number, text: string, now: Date): Promise<boolean> {
    const resume = step === 0 && email.attachResume ? await this.resumeFile(email.userId, email.application.resumeId) : null;
    try {
      const from = (await this.gmail.sender(email.userId)).email!;
      const messageId = `${randomUUID()}@${from.split('@')[1]}`;
      // Claimed only if the user has not stopped it since we read it. The unique step makes a second claim fail.
      const claim = await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.recruiterEmail.updateMany({ where: { id: email.id, status: email.status, sentCount: step }, data: { updatedAt: now } });
        return count ? tx.recruiterEmailSend.create({ data: { recruiterEmailId: email.id, step, messageId, createdAt: now } }) : null;
      });
      if (!claim) return false;
      let sentId: string;
      try {
        sentId = await this.gmail.sendAsUser(email.userId, {
          to: email.toEmail,
          subject: step === 0 ? email.subject : `Re: ${email.subject}`,
          text: withOptOut(text),
          messageId,
          replyingTo: email.sends.map((s: any) => s.messageId),
          ...(resume ? { attachment: { filename: resume.name, path: resume.path } } : {}),
        });
      } catch (err: any) {
        if (err instanceof MailNotSentError) {
          this.logger.warn(`Recruiter email ${email.id}: ${err.message}`);
          await this.prisma.recruiterEmailSend.delete({ where: { id: claim.id } });
          await this.fail(email, 'refused');
        } else {
          this.logger.error(`Recruiter email ${email.id} may or may not have been sent: ${String(err?.message ?? err).slice(0, 160)}`);
          await this.fail(email, 'unsure');
        }
        return false;
      }
      const more = step < (email.followUps as string[]).length;
      await this.prisma.$transaction([
        this.prisma.recruiterEmailSend.update({ where: { id: claim.id }, data: { state: 'sent', messageId: sentId } }),
        this.prisma.recruiterEmail.update({ where: { id: email.id }, data: { sentCount: step + 1, lastSentAt: now, lastCheckedAt: now } }),
        // Leaves it stopped if the user stopped it in the meantime.
        this.prisma.recruiterEmail.updateMany({
          where: { id: email.id, status: { in: LIVE } },
          data: { status: 'active', nextSendAt: more ? new Date(now.getTime() + FOLLOW_UP_DAYS[step] * DAY) : null },
        }),
        this.prisma.applicationTimeline.create({
          data: { applicationId: email.applicationId, status: 'OUTREACH', details: step === 0 ? `Your email went to ${email.toEmail}` : `Follow-up ${step} went to ${email.toEmail}`, automated: step > 0 || email.auto },
        }),
      ]);
      return true;
    } finally {
      await resume?.cleanup();
    }
  }

  /** Reads the mailbox for an answer and acts on it. */
  private async stillUnanswered(email: any, now: Date): Promise<boolean> {
    const sent = email.sends.filter((s: any) => s.state === 'sent');
    if (!sent.length) return false;
    const answers = await this.gmail.answersTo(email.userId, {
      address: email.toEmail,
      messageIds: sent.map((s: any) => s.messageId),
      since: sent[0].createdAt,
    });
    await this.prisma.recruiterEmail.update({ where: { id: email.id }, data: { lastCheckedAt: now } });
    const about = `${email.application.job.title} at ${email.application.job.company.name}`;
    const { userId, toEmail } = email;
    if (answers.some((a) => !a.deliveryFailure && asksToStop(a.text))) {
      await this.block(userId, toEmail, 'opted_out');
      await this.end(email, 'opted_out');
      await this.tell(email, `${toEmail} replied to you`, `${about}. We read it as a request to stop, so you won’t write to them again. The reply is in your Gmail.`);
      return false;
    }
    if (answers.some((a) => a.deliveryFailure)) {
      await this.block(userId, toEmail, 'bounced');
      await this.end(email, 'bounced');
      await this.tell(email, `Your email to ${toEmail} couldn’t be delivered`, about);
      return false;
    }
    // It can be a colleague who answers.
    const reply = answers.find((a) => !a.automatic);
    if (reply) {
      const { count } = await this.prisma.recruiterEmail.updateMany({ where: { id: email.id, status: 'active' }, data: { status: 'replied', nextSendAt: null } });
      if (count) {
        await this.prisma.applicationTimeline.create({ data: { applicationId: email.applicationId, status: 'OUTREACH', details: `${reply.from} replied to you`, automated: true } });
        await this.tell(email, `${reply.from} replied to you`, `${about}. The reply is in your Gmail.`);
      }
      return false;
    }
    if (answers.length) {
      await this.end(email, 'auto_reply');
      await this.tell(email, `Automatic reply from ${toEmail}`, `${about}. We’ve stopped the follow-ups. The reply is in your Gmail.`);
      return false;
    }
    return true;
  }

  private async resumeFile(userId: string, resumeId: string | null) {
    const [own, masters, profile] = await Promise.all([
      resumeId ? this.prisma.resume.findFirst({ where: { id: resumeId, userId } }) : null,
      this.prisma.resume.findMany({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' }, take: 5 }),
      this.prisma.applicationProfile.findUnique({ where: { userId } }),
    ]);
    const { fileKey } = pickResumeFile(own, masters);
    if (!fileKey) throw new Error('the resume file is gone');
    const name = resumeFileName(profile, (/\.(pdf|docx?)$/i.exec(fileKey)?.[0] ?? '.pdf').toLowerCase());
    const { path, cleanup } = await this.storage.downloadToTempFile(fileKey, name);
    return { name, path, cleanup };
  }

  private async end(email: any, stopReason: StopReason): Promise<false> {
    await this.prisma.recruiterEmail.updateMany({ where: { id: email.id, status: { in: LIVE } }, data: { status: 'stopped', stopReason, nextSendAt: null } });
    return false;
  }

  private async fail(email: any, error: 'refused' | 'unsure') {
    await this.prisma.recruiterEmail.updateMany({ where: { id: email.id, status: { in: LIVE } }, data: { status: 'failed', error, nextSendAt: null } });
    await this.tell(
      email,
      error === 'refused' ? `Gmail didn’t send your email to ${email.toEmail}` : `Your email to ${email.toEmail} may not have gone out`,
      error === 'refused' ? 'Nothing was sent. You can try again.' : 'Look in your Gmail sent folder. We won’t try again on our own.',
    );
  }

  private async block(userId: string, email: string, reason: 'opted_out' | 'bounced') {
    await this.prisma.recruiterEmailBlock.upsert({ where: { userId_email: { userId, email } }, create: { userId, email, reason }, update: {} });
  }

  private tell(email: any, title: string, body: string) {
    return this.notifications.notify(email.userId, { kind: 'info', title, body, link: '/outreach' });
  }
}
