import { DynamicModule, Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { BullModule } from '@nestjs/bullmq';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_GUARD } from '@nestjs/core';

import { validate } from './config/env.validation';
import { ProcessRole, runsBackground } from './common/process-role';
import { AppLoggingModule } from './common/logging/logging.module';
import { AutomationProcessor } from './modules/automation/automation.processor';
import { ResumeRenderProcessor } from './modules/resumes/resume-render.processor';
import { EphemeralModule } from './common/ephemeral/ephemeral.module';
import { CryptoModule } from './common/crypto/crypto.module';
import { JwtAuthGuard } from './common/guards/jwt-auth.guard';
import { RolesGuard } from './common/guards/roles.guard';

import { PrismaModule } from './modules/prisma/prisma.module';
import { AuthModule } from './modules/auth/auth.module';
import { UsersModule } from './modules/users/users.module';
import { ResumesModule } from './modules/resumes/resumes.module';
import { JobsModule } from './modules/jobs/jobs.module';
import { ApplicationsModule } from './modules/applications/applications.module';
import { CompaniesModule } from './modules/companies/companies.module';
import { QueueModule } from './modules/queue/queue.module';
import { NotificationsModule } from './modules/notifications/notifications.module';
import { HealthModule } from './modules/health/health.module';
import { LlmModule } from './modules/llm/llm.module';
import { AgentsModule } from './modules/agents/agents.module';
import { BrowserModule } from './modules/browser/browser.module';
import { WebsocketsModule } from './modules/websockets/websockets.module';

import { AutomationModule } from './modules/automation/automation.module';
import { TelegramModule } from './modules/telegram/telegram.module';
import { ScraperModule } from './modules/scraper/scraper.module';
import { GmailModule } from './modules/gmail/gmail.module';
import { StorageModule } from './modules/storage/storage.module';
import { AutopilotModule } from './modules/autopilot/autopilot.module';
import { ProfileModule } from './modules/profile/profile.module';
import { InboxModule } from './modules/inbox/inbox.module';
import { AtsModule } from './modules/ats/ats.module';
import { SponsorsModule } from './modules/sponsors/sponsors.module';
import { DiscoveryModule } from './modules/discovery/discovery.module';
import { ExtensionModule } from './modules/extension/extension.module';
import { SiteAccountsModule } from './modules/site-accounts/site-accounts.module';
import { MatchingModule } from './modules/matching/matching.module';
import { AuditModule } from './modules/audit/audit.module';
import { BillingModule } from './modules/billing/billing.module';
import { OwnAiModule } from './modules/own-ai/own-ai.module';
import { AiKeysModule } from './modules/ai-keys/ai-keys.module';
import { AccountModule } from './modules/account/account.module';
import { InsightsModule } from './modules/insights/insights.module';
import { JobLeadsModule } from './modules/job-leads/job-leads.module';
import { ApplicationRepliesModule } from './modules/application-replies/application-replies.module';
import { JobSitesModule } from './modules/job-sites/job-sites.module';
import { TelegramInboxModule } from './modules/telegram-inbox/telegram-inbox.module';
import { GovJobsModule } from './modules/gov-jobs/gov-jobs.module';
import { PersonalAnswersModule } from './modules/personal-answers/personal-answers.module';
import { TeamModule } from './modules/team/team.module';
import { GovDocumentsModule } from './modules/gov-documents/gov-documents.module';
import { RecruiterEmailsModule } from './modules/recruiter-emails/recruiter-emails.module';
import { OutreachModule } from './modules/outreach/outreach.module';
import { LinkedInConnectionsModule } from './modules/linkedin-connections/linkedin-connections.module';
import { LinkedInPostsModule } from './modules/linkedin-posts/linkedin-posts.module';
import { ReferralsModule } from './modules/referrals/referrals.module';
import { AdminModule } from './modules/admin/admin.module';
import { RetentionModule } from './modules/retention/retention.module';

@Module({
  imports: [
    // Configuration
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: ['.env', '../../.env'],
      validate,
    }),

    // BullMQ - Job Queues
    BullModule.forRootAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: (config: ConfigService) => ({
        connection: {
          host: config.get('REDIS_HOST', 'localhost'),
          port: config.get('REDIS_PORT', 6379),
          password: config.get('REDIS_PASSWORD') || undefined,
          db: 0, // DB 0 for queues
        },
        // Apply jobs set their own options (attempts: 1, retries are driven by
        // Application.retryCount/nextRetryAt). These defaults must NOT auto-retry.
        defaultJobOptions: {
          removeOnComplete: { count: 1000 },
          removeOnFail: { count: 5000 },
          attempts: 1,
        },
      }),
    }),

    // Structured logging (request ids, redaction)
    AppLoggingModule,

    // NOTE: ScheduleModule is added per role in AppModule.register(): without it every @Cron is inert.

    // Core Modules
    CryptoModule,
    EphemeralModule,
    PrismaModule,
    HealthModule,
    AuthModule,
    UsersModule,
    ResumesModule,
    JobsModule,
    ApplicationsModule,
    CompaniesModule,
    QueueModule,
    NotificationsModule,
    LlmModule,
    AgentsModule,
    BrowserModule,
    AutomationModule,
    TelegramModule,
    TelegramInboxModule,
    ScraperModule,
    GmailModule,
    WebsocketsModule,
    StorageModule,
    AutopilotModule,
    ProfileModule,
    InboxModule,
    AtsModule,
    MatchingModule,
    DiscoveryModule,
    SponsorsModule,
    ExtensionModule,
    SiteAccountsModule,
    AuditModule,
    BillingModule,
    AiKeysModule,
    OwnAiModule,
    AccountModule,
    InsightsModule,
    OutreachModule,
    LinkedInConnectionsModule,
    LinkedInPostsModule,
    JobLeadsModule,
    ApplicationRepliesModule,
    JobSitesModule,
    GovJobsModule,
    PersonalAnswersModule,
    TeamModule,
    GovDocumentsModule,
    RecruiterEmailsModule,
    ReferralsModule,
    AdminModule,
    RetentionModule,
  ],
  providers: [
    // Order matters: authenticate first, then authorize by role
    { provide: APP_GUARD, useClass: JwtAuthGuard },
    { provide: APP_GUARD, useClass: RolesGuard },
  ],
})
export class AppModule {
  /**
   * Wires the module graph for a process role (see common/process-role.ts).
   * Crons run only where ScheduleModule is imported, i.e. worker|all.
   */
  static register(role: ProcessRole): DynamicModule {
    return {
      module: AppModule,
      imports: runsBackground(role) ? [ScheduleModule.forRoot()] : [],
    };
  }
}

/**
 * In the api role the apply-queue processor must not start. Its module also serves HTTP routes
 * (so it cannot simply be left out of the graph), and @nestjs/bullmq registers a Worker for every
 * @Processor class it finds. Removing the processor metadata makes the explorer skip it; the no-op
 * bootstrap hook avoids a spurious "worker not initialized" warning. Call before NestFactory.create.
 * Irreversible for the lifetime of the process, which is the point.
 */
export function disableBackgroundProcessors(role: ProcessRole): void {
  if (runsBackground(role)) return;
  for (const processor of [AutomationProcessor, ResumeRenderProcessor]) {
    Reflect.deleteMetadata('bullmq:processor_metadata', processor);
    Reflect.deleteMetadata('bullmq:worker_metadata', processor);
  }
  AutomationProcessor.prototype.onApplicationBootstrap = () => undefined;
}
