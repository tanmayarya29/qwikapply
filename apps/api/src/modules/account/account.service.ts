import { BadRequestException, Injectable, Logger, NotFoundException, Optional } from '@nestjs/common';
import { EncryptionService } from '../../common/crypto/encryption.service';
import { StorageService } from '../storage/storage.service';
import { PrismaService } from '../prisma/prisma.service';
import { AuditAction, AuditService } from '../audit/audit.service';
import { BillingService } from '../billing/billing.service';
import { stripSecrets } from './redact';

@Injectable()
export class AccountService {
  private readonly logger = new Logger(AccountService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
    private readonly billing: BillingService,
    @Optional() private readonly storage?: StorageService,
    @Optional() private readonly encryption?: EncryptionService,
  ) {}

  /** Everything we hold about the user, minus secrets (passwords, tokens, encrypted blobs, key material). */
  async export(userId: string, ip?: string) {
    const p = this.prisma;
    const user = await p.user.findUnique({
      where: { id: userId },
      select: { id: true, email: true, name: true, phone: true, avatarUrl: true, role: true, telegramChatId: true, createdAt: true, updatedAt: true },
    });
    if (!user) throw new NotFoundException('User not found');

    const [
      resumes, applications, qaBank, inboxItems, notifications, notificationSettings, autopilot, profile,
      follows, preferences, discoveredQuestions, platformAccounts, gmail, devices, aiKeys, subscription,
      usageByTask, usageTotals, audit, jobLeads, outreach, recruiterEmails, recruiterEmailBlocks,
      linkedInConnections, connectionAsks, linkedInReach, siteProfiles,
      govJobs, govDocuments, govDetails, personalAnswers,
    ] = await Promise.all([
      p.resume.findMany({
        where: { userId },
        select: { id: true, type: true, name: true, fileUrl: true, atsScore: true, deviationPct: true, targetJobId: true, contentJson: true, createdAt: true, updatedAt: true },
      }),
      p.application.findMany({
        where: { userId },
        select: {
          id: true, status: true, matchScore: true, matchReason: true, notes: true, appliedAt: true, retryCount: true,
          lastError: true, createdAt: true, updatedAt: true, resumeId: true,
          job: { select: { id: true, title: true, url: true, platform: true, location: true, company: { select: { name: true } } } },
          timeline: { select: { status: true, details: true, automated: true, createdAt: true }, orderBy: { createdAt: 'asc' } },
        },
      }),
      p.qAEntry.findMany({ where: { userId }, select: { id: true, question: true, answer: true, category: true, source: true, usageCount: true, createdAt: true } }),
      p.inboxItem.findMany({ where: { userId }, select: { id: true, applicationId: true, kind: true, status: true, title: true, payload: true, response: true, createdAt: true, resolvedAt: true } }),
      p.notification.findMany({ where: { userId }, select: { id: true, kind: true, title: true, body: true, link: true, readAt: true, createdAt: true } }),
      p.notificationSettings.findUnique({ where: { userId } }),
      p.autopilotSettings.findUnique({ where: { userId } }),
      p.applicationProfile.findUnique({ where: { userId } }),
      p.careerMonitor.findMany({
        where: { userId },
        select: { id: true, careerUrl: true, keywords: true, frequency: true, autoApply: true, isActive: true, lastChecked: true, createdAt: true, company: { select: { name: true, domain: true } } },
      }),
      p.jobPreference.findUnique({ where: { userId } }),
      p.discoveredQuestion.findMany({ where: { userId }, select: { questionText: true, fieldType: true, company: true, platform: true, frequency: true, answered: true, createdAt: true } }),
      p.platformAccount.findMany({ where: { userId }, select: { id: true, platform: true, email: true, status: true, isActive: true, createdAt: true } }),
      p.gmailConfig.findUnique({ where: { userId }, select: { type: true, email: true, status: true, createdAt: true } }),
      p.extensionDevice.findMany({ where: { userId }, select: { id: true, name: true, lastSeenAt: true, revokedAt: true, createdAt: true } }),
      p.userProviderKey.findMany({ where: { userId }, select: { provider: true, hint: true, createdAt: true } }),
      p.subscription.findUnique({ where: { userId }, select: { plan: true, status: true, currentPeriodEnd: true, createdAt: true } }),
      p.llmUsage.groupBy({ by: ['task', 'provider'], where: { userId }, _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true } }),
      p.llmUsage.aggregate({ where: { userId }, _count: { _all: true }, _sum: { inputTokens: true, outputTokens: true } }),
      p.auditLog.findMany({ where: { userId }, orderBy: { createdAt: 'desc' }, take: 1000, select: { actor: true, action: true, target: true, meta: true, ip: true, createdAt: true } }),
      p.jobLead.findMany({ where: { userId }, select: { source: true, title: true, company: true, location: true, url: true, emailedAt: true, dismissedAt: true } }),
      p.outreachMessage.findMany({ where: { userId }, select: { applicationId: true, kind: true, text: true, status: true, sentAt: true, createdAt: true } }),
      p.recruiterEmail.findMany({
        where: { userId },
        select: { applicationId: true, purpose: true, toEmail: true, addressSource: true, subject: true, body: true, followUps: true, status: true, stopReason: true, sentCount: true, lastSentAt: true, createdAt: true },
      }),
      p.recruiterEmailBlock.findMany({ where: { userId }, select: { email: true, reason: true, createdAt: true } }),
      p.linkedInConnection.findMany({ where: { userId }, select: { name: true, profileUrl: true, company: true, position: true, connectedOn: true, importedAt: true } }),
      p.connectionAsk.findMany({ where: { userId }, select: { applicationId: true, profileUrl: true, askedAt: true } }),
      p.linkedInReach.findMany({ where: { userId }, select: { applicationId: true, kind: true, state: true, name: true, profileUrl: true, createdAt: true } }),
      p.siteProfile.findMany({ where: { userId }, select: { site: true, text: true, skills: true, readAt: true } }),
      p.govJobSave.findMany({ where: { userId }, select: { status: true, createdAt: true, govJob: { select: { title: true, noticeUrl: true, closesAt: true } } } }),
      p.govDocument.findMany({ where: { userId }, select: { kind: true, name: true, mimeType: true, size: true, createdAt: true } }),
      p.govDetails.findUnique({ where: { userId }, select: { data: true, personal: true } }),
      p.personalAnswers.findUnique({ where: { userId } }),
    ]);

    await this.audit.record({ userId, actor: userId, action: AuditAction.AccountExport, ip });

    return stripSecrets({
      exportedAt: new Date().toISOString(),
      user,
      resumes,
      applications,
      qaBank,
      inbox: inboxItems,
      outreach,
      jobLeads,
      recruiterEmails,
      recruiterEmailBlocks,
      linkedInConnections,
      connectionAsks,
      linkedInReach,
      siteProfiles,
      governmentJobs: govJobs,
      governmentDocuments: govDocuments,
      governmentFormDetails: this.openDetails(govDetails?.data),
      personalAnswers: personalAnswers && { ...personalAnswers, data: this.openDetails(personalAnswers.data) },
      governmentPersonalDetails: this.openDetails(govDetails?.personal),
      notifications,
      notificationSettings,
      autopilot,
      applicationProfile: profile,
      follows,
      jobPreferences: preferences,
      discoveredQuestions,
      platformAccounts,
      gmail,
      extensionDevices: devices,
      aiKeys,
      subscription,
      usage: {
        calls: usageTotals._count._all,
        inputTokens: usageTotals._sum.inputTokens ?? 0,
        outputTokens: usageTotals._sum.outputTokens ?? 0,
        byTask: usageByTask.map((u) => ({
          task: u.task, provider: u.provider, calls: u._count._all,
          inputTokens: u._sum.inputTokens ?? 0, outputTokens: u._sum.outputTokens ?? 0,
        })),
      },
      auditLog: audit,
    });
  }

  private openDetails(sealed: string | null | undefined): unknown {
    return sealed && this.encryption ? this.encryption.decryptJson(sealed) : null;
  }

  /**
   * Permanently deletes the user and everything cascading from them. The audit entry is written first
   * and deliberately survives (no FK): it records that, and when, the deletion happened.
   */
  async delete(userId: string, confirm: string, ip?: string) {
    if (confirm !== 'DELETE') throw new BadRequestException('Send {"confirm":"DELETE"} to delete your account');
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: { id: true, role: true } });
    if (!user) throw new NotFoundException('User not found');
    if (user.role === 'admin') {
      const admins = await this.prisma.user.count({ where: { role: 'admin' } });
      if (admins <= 1) throw new BadRequestException('Cannot delete the last admin account');
    }

    const files = await this.prisma.resume.findMany({ where: { userId, fileUrl: { not: null } }, select: { fileUrl: true } });
    const govFiles = await this.prisma.govDocument.findMany({ where: { userId }, select: { objectKey: true } });
    const objectKeys = [...files.map((f) => f.fileUrl as string), ...govFiles.map((f) => f.objectKey)];
    const stripeCancelled = await this.billing.cancelForUser(userId);

    await this.audit.record({
      userId,
      actor: userId,
      action: AuditAction.AccountDelete,
      ip,
      meta: { storageObjects: objectKeys.length, stripeCancelled },
    });

    // LlmUsage has no FK to users, so it is not covered by the cascade.
    await this.prisma.$transaction([
      this.prisma.llmUsage.deleteMany({ where: { userId } }),
      this.prisma.user.delete({ where: { id: userId } }),
    ]);

    // Uploaded files (resumes, government documents) are removed after the rows; failures are reported, never fatal.
    let pending = objectKeys.length;
    if (objectKeys.length && this.storage) pending = await this.storage.deleteObjects(objectKeys);
    if (pending) this.logger.warn(`Account ${userId} deleted; ${pending} storage object(s) could not be removed`);
    return { deleted: true, storageObjectsPendingDeletion: pending };
  }

  ownAudit(userId: string, limit?: number) {
    return this.audit.listRaw({ userId, limit });
  }
}
