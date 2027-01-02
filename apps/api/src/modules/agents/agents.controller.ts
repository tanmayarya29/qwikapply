import { Controller, Post, Body, Get, Param, Patch, Delete, Query, NotFoundException, BadRequestException } from '@nestjs/common';
import { isUserOnly } from '../../common/form-rules/user-only';
import { SupervisorAgent } from './core/supervisor';
import { JobMatcherAgent } from './specialized/job-matcher.agent';
import { ResumeTailorAgent } from './specialized/resume-tailor.agent';
import { QALearnerAgent } from './specialized/qa-learner.agent';
import { StatusCheckerAgent } from './specialized/status-checker.agent';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { AgentActivityEntryDto, AgentProgressResponseDto, ClassifyEmailResponseDto, DeletedDto, PlatformBreakdownDto, QAEntryDto, SwarmLaneDto } from './dto/qa-response.dto';
import { APPLIED_STATUSES, AppStatus, IN_PROGRESS_STATUSES, isUnconfirmed } from '../applications/statuses';
import { PrismaService } from '../prisma/prisma.service';
import { saysTooLittle } from '../profile/answer-resolver';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  AnswerBatchDto, AnswerQuestionDto, AtsScoreDto, ClassifyEmailDto, ExpandKeywordsDto, LearnCorrectionDto,
  RouteTaskDto, TailorResumeDto, UpdateQAEntryDto,
} from './dto/agents.dto';

@Controller('agents')
export class AgentsController {
  constructor(
    private readonly supervisor: SupervisorAgent,
    private readonly jobMatcher: JobMatcherAgent,
    private readonly resumeTailor: ResumeTailorAgent,
    private readonly qaLearner: QALearnerAgent,
    private readonly statusChecker: StatusCheckerAgent,
    private readonly prisma: PrismaService,
  ) {}

  /** Unified view of all parallel execution lanes across backend and browser extension. */
  @Get('lanes')
  @ApiOkResponse({ type: SwarmLaneDto, isArray: true })
  async lanes(@CurrentUser('sub') userId: string): Promise<SwarmLaneDto[]> {
    const now = new Date();
    const dayAgo = new Date(now.getTime() - 86_400_000);
    const [settings, matchedCount, queuedAts, submittedToday, submittedLiToday, submittedSitesToday, needsBrowser, openGov, inboxWaiting, siteApplying] = await Promise.all([
      this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { paused: true, pausedAgents: true, linkedinApplyEnabled: true, linkedinHoldUntil: true } }),
      this.prisma.application.count({ where: { userId, archivedAt: null, status: AppStatus.MATCHED } }),
      this.prisma.application.count({ where: { userId, archivedAt: null, status: AppStatus.QUEUED } }),
      this.prisma.application.count({ where: { userId, archivedAt: null, appliedAt: { gte: dayAgo } } }),
      this.prisma.application.count({ where: { userId, archivedAt: null, appliedAt: { gte: dayAgo }, job: { platform: 'linkedin' } } }),
      this.prisma.application.count({ where: { userId, archivedAt: null, appliedAt: { gte: dayAgo }, job: { platform: { in: ['instahyre', 'naukri', 'foundit'] } } } }),
      this.prisma.application.count({ where: { userId, archivedAt: null, status: AppStatus.NEEDS_INPUT, submitAttemptedAt: null, job: { platform: 'linkedin' } } }),
      this.prisma.govJob.count({ where: { closesAt: { gte: now }, OR: [{ ownerId: null }, { ownerId: userId }] } }),
      this.prisma.inboxItem.count({ where: { userId, status: 'open' } }),
      this.prisma.siteApplying.findMany({ where: { userId }, select: { onAt: true, holdUntil: true } }),
    ]);
    const pausedAgents = settings?.pausedAgents ?? [];
    const liHeld = !!(settings?.linkedinHoldUntil && settings.linkedinHoldUntil > now);
    const anySiteOn = siteApplying.some((s) => !!s.onAt);
    const anySiteHeld = siteApplying.some((s) => s.holdUntil && s.holdUntil > now);
    const atsToday = Math.max(0, submittedToday - submittedLiToday - submittedSitesToday);
    return [
      { id: 'finder', name: 'Job finder', agent: 'JobMatcherAgent', mode: 'parallel', state: settings?.paused || pausedAgents.includes('finder') ? 'paused' : 'active', queued: matchedCount, completedToday: 0, detail: `${matchedCount} matched job(s) ready to evaluate.` },
      { id: 'ats', name: 'ATS applier pool', agent: 'OrchestratorService', mode: 'parallel', state: settings?.paused || pausedAgents.includes('applier') ? 'paused' : queuedAts > 0 ? 'active' : 'idle', queued: queuedAts, completedToday: atsToday, detail: `${queuedAts} queued headless ATS job(s); ${atsToday} sent in last 24h.` },
      { id: 'browser_linkedin', name: 'LinkedIn Easy Apply', agent: 'PageAnalyzerAgent', mode: 'sequential_tab', state: liHeld ? 'held' : settings?.paused || !settings?.linkedinApplyEnabled || pausedAgents.includes('linkedin') ? 'paused' : 'active', queued: needsBrowser, completedToday: submittedLiToday, detail: liHeld ? 'Resting after a LinkedIn check or warning.' : `${submittedLiToday} sent in last 24h. One sequential tab per user.` },
      { id: 'browser_sites', name: 'Job sites (Instahyre/Naukri/Foundit)', agent: 'PageAnalyzerAgent', mode: 'round_robin_tab', state: anySiteHeld ? 'held' : anySiteOn ? 'active' : 'idle', queued: 0, completedToday: submittedSitesToday, detail: anySiteHeld ? `Paused temporarily on at least one site; ${submittedSitesToday} sent in last 24h.` : anySiteOn ? `${submittedSitesToday} sent in last 24h. Round-robin across connected sites.` : 'Enable a site under Job sites to run.' },
      { id: 'gov_hitl', name: 'Government jobs (HITL)', agent: 'GovApplyAgent', mode: 'guided_hitl', state: openGov > 0 ? 'active' : 'idle', queued: openGov, completedToday: 0, detail: `${openGov} open official posting(s); OTP, payment, and submit stay with you.` },
      { id: 'status_checker', name: 'Status checker', agent: 'StatusCheckerAgent', mode: 'email_sync', state: settings?.paused || pausedAgents.includes('mail') ? 'paused' : 'active', queued: inboxWaiting, completedToday: 0, detail: `${inboxWaiting} open Inbox item(s) waiting for review or confirmation.` },
    ];
  }

  /** Per-platform application breakdown and unified agent progress/audit trail for the current user. */
  @Get('activity')
  @ApiOkResponse({ type: AgentProgressResponseDto })
  async activity(
    @CurrentUser('sub') userId: string,
    @Query('platform') platform?: string,
    @Query('source') source?: string,
    @Query('limit') limit?: string,
  ): Promise<AgentProgressResponseDto> {
    const take = Math.min(Math.max(Number(limit) || 60, 1), 200);
    const platFilter = platform?.trim().toLowerCase() || null;
    const srcFilter = source === 'timeline' || source === 'automation' || source === 'audit' ? source : null;
    const dayAgo = new Date(Date.now() - 86_400_000);

    const [apps, timeline, automation, audits] = await Promise.all([
      this.prisma.application.findMany({
        where: { userId, archivedAt: null },
        select: { status: true, appliedAt: true, submitAttemptedAt: true, lastError: true, job: { select: { platform: true } } },
      }),
      !srcFilter || srcFilter === 'timeline'
        ? this.prisma.applicationTimeline.findMany({
            where: {
              application: {
                userId,
                ...(platFilter ? { job: { platform: platFilter } } : {}),
              },
            },
            orderBy: { createdAt: 'desc' },
            take,
            select: {
              id: true,
              applicationId: true,
              status: true,
              details: true,
              automated: true,
              createdAt: true,
              application: {
                select: { job: { select: { title: true, platform: true, company: { select: { name: true } } } } },
              },
            },
          })
        : Promise.resolve([]),
      (!srcFilter || srcFilter === 'automation') && !platFilter
        ? this.prisma.automationLog.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            take,
            select: { id: true, agent: true, action: true, status: true, details: true, duration: true, createdAt: true },
          })
        : Promise.resolve([]),
      !srcFilter || srcFilter === 'audit'
        ? this.prisma.auditLog.findMany({
            where: { userId },
            orderBy: { createdAt: 'desc' },
            take,
            select: { id: true, actor: true, action: true, meta: true, createdAt: true },
          })
        : Promise.resolve([]),
    ]);

    const byPlatform = new Map<string, PlatformBreakdownDto>();
    for (const a of apps) {
      const p = (a.job?.platform || 'generic').trim().toLowerCase();
      let row = byPlatform.get(p);
      if (!row) {
        row = { platform: p, total: 0, submitted: 0, submitted24h: 0, needsInput: 0, unconfirmed: 0, inProgress: 0, failed: 0 };
        byPlatform.set(p, row);
      }
      row.total++;
      if (APPLIED_STATUSES.includes(a.status)) {
        row.submitted++;
        if (a.appliedAt && a.appliedAt >= dayAgo) row.submitted24h++;
      } else if (IN_PROGRESS_STATUSES.includes(a.status)) {
        row.inProgress++;
      } else if (isUnconfirmed(a)) {
        row.unconfirmed++;
      } else if (a.status === AppStatus.NEEDS_INPUT) {
        row.needsInput++;
      } else if (a.status === AppStatus.FAILED) {
        row.failed++;
      }
    }
    const platforms = Array.from(byPlatform.values()).sort(
      (a, b) => b.submitted24h - a.submitted24h || b.submitted - a.submitted || b.total - a.total || a.platform.localeCompare(b.platform),
    );

    const agentForPlatform = (p: string) => {
      if (p === 'linkedin') return 'LinkedIn Extension';
      if (p === 'instahyre' || p === 'naukri' || p === 'foundit') return 'Site Extension';
      if (p === 'gov' || p === 'government') return 'GovApplyAgent';
      return 'Applier';
    };

    const entries: AgentActivityEntryDto[] = [];
    for (const t of timeline) {
      const p = t.application.job.platform || null;
      entries.push({
        id: `tl:${t.id}`,
        source: 'timeline',
        at: t.createdAt,
        agent: t.automated ? agentForPlatform(p ?? '') : 'You',
        platform: p,
        status: t.status.toLowerCase(),
        title: `${t.application.job.title} · ${t.application.job.company.name}`,
        detail: t.details?.slice(0, 280) ?? null,
        applicationId: t.applicationId,
        automated: t.automated,
      });
    }
    for (const l of automation) {
      entries.push({
        id: `auto:${l.id}`,
        source: 'automation',
        at: l.createdAt,
        agent: l.agent,
        platform: null,
        status: l.status.toLowerCase(),
        title: l.action,
        detail: [l.details?.slice(0, 240), l.duration != null ? `${l.duration}ms` : null].filter(Boolean).join(' · ') || null,
        applicationId: null,
        automated: true,
      });
    }
    for (const a of audits) {
      const meta = (a.meta && typeof a.meta === 'object' ? a.meta : {}) as Record<string, unknown>;
      const site = typeof meta.site === 'string' ? meta.site.toLowerCase() : null;
      const reason = typeof meta.reason === 'string' ? meta.reason : null;
      const inferredPlatform = site ?? (a.action.startsWith('linkedin') ? 'linkedin' : null);
      if (platFilter && inferredPlatform !== platFilter) continue;
      entries.push({
        id: `aud:${a.id}`,
        source: 'audit',
        at: a.createdAt,
        agent: a.actor === 'system' ? 'System' : a.actor.startsWith('admin:') ? 'Admin' : 'You',
        platform: inferredPlatform,
        status: a.action.includes('fail') || a.action.includes('hold') ? 'warning' : 'recorded',
        title: a.action.replace(/[._]/g, ' '),
        detail: [site ? `site: ${site}` : null, reason ? `reason: ${reason}` : null].filter(Boolean).join(' · ') || null,
        applicationId: null,
        automated: a.actor === 'system',
      });
    }

    entries.sort((a, b) => new Date(b.at).getTime() - new Date(a.at).getTime());
    return { platforms, activity: entries.slice(0, take) };
  }

  /** Classify an application email subject/snippet into offer/interview/assessment/rejection/confirmation. */
  @Post('status/classify')
  @ApiCreatedResponse({ type: ClassifyEmailResponseDto })
  classifyEmail(@CurrentUser('sub') userId: string, @Body() body: ClassifyEmailDto) {
    return this.statusChecker.classifyEmail(body.subject, body.snippet ?? '', userId);
  }

  /**
   * Route a task through the supervisor to the appropriate agent.
   */
  @Post('route')
  async routeTask(@CurrentUser('sub') userId: string, @Body() body: RouteTaskDto) {
    const decision = await this.supervisor.route(body.task, {
      ...body.context,
      userId, // always the authenticated user; context can never override it
    });
    return { decision };
  }

  /**
   * Expand role keywords into synonyms.
   */
  @Post('jobs/expand-keywords')
  async expandKeywords(@Body() body: ExpandKeywordsDto) {
    const result = await this.jobMatcher.quickExpand(body.keywords, body.experienceYears);
    return result;
  }

  /**
   * Tailor a resume for a specific job description.
   */
  @Post('resume/tailor')
  async tailorResume(
    @CurrentUser('sub') userId: string,
    @Body() body: TailorResumeDto,
  ) {
    const result = await this.resumeTailor.tailorForJob(
      userId,
      body.jobId || 'standalone',
      body.jobDescription,
      body.maxDeviation ?? 20,
    );
    return result;
  }

  /**
   * Score a resume against a job description (ATS check).
   */
  @Post('resume/ats-score')
  async atsScore(@CurrentUser('sub') userId: string, @Body() body: AtsScoreDto) {
    return this.resumeTailor.scoreATS(body.resumeText, body.jobDescription, userId);
  }

  /**
   * Answer an application form question.
   */
  @Post('qa/answer')
  async answerQuestion(
    @CurrentUser('sub') userId: string,
    @Body() body: AnswerQuestionDto,
  ) {
    return this.qaLearner.answerQuestion(userId, body.question, body.fieldType);
  }

  /**
   * Batch answer multiple form questions.
   */
  @Post('qa/answer-batch')
  async answerBatch(
    @CurrentUser('sub') userId: string,
    @Body() body: AnswerBatchDto,
  ) {
    return this.qaLearner.answerBatch(userId, body.questions);
  }

  /**
   * Submit a user correction to teach the Q&A agent.
   */
  @Post('qa/learn')
  async learnCorrection(
    @CurrentUser('sub') userId: string,
    @Body() body: LearnCorrectionDto,
  ) {
    if (isUserOnly(body.question)) throw new BadRequestException('Visa, legal and personal answers belong on the page “Answers only you can give”, where they are encrypted.');
    await this.qaLearner.learnCorrection(userId, body.question, body.answer, body.category);
    return { learned: true };
  }

  // ---- Q&A Bank CRUD ----

  private async assertQAOwned(userId: string, id: string, toStore = false) {
    const entry = await this.prisma.qAEntry.findFirst({ where: { id, userId }, select: { id: true, question: true } });
    if (!entry) throw new NotFoundException('Q&A entry not found');
    if (toStore && isUserOnly(entry.question)) throw new BadRequestException('Visa, legal and personal answers belong on the page “Answers only you can give”, where they are encrypted.');
  }

  /**
   * List all Q&A entries for the user.
   */
  @Get('qa')
  @ApiOkResponse({ type: QAEntryDto, isArray: true })
  async listQAEntries(@CurrentUser('sub') userId: string, @Query('source') source?: string) {
    const where: { userId: string; source?: string } = { userId };
    if (source) where.source = source;

    const entries = await this.prisma.qAEntry.findMany({
      where,
      orderBy: [{ source: 'asc' }, { createdAt: 'desc' }],
    });
    return entries.map((e) => ({ ...e, tooShort: saysTooLittle(e.question, e.answer) }));
  }

  /**
   * Update a Q&A entry answer.
   */
  @Patch('qa/:id')
  @ApiOkResponse({ type: QAEntryDto })
  async updateQAEntry(
    @CurrentUser('sub') userId: string,
    @Param('id') id: string,
    @Body() body: UpdateQAEntryDto,
  ) {
    await this.assertQAOwned(userId, id, true);
    const entry = await this.prisma.qAEntry.update({
      where: { id },
      data: {
        answer: body.answer,
        category: body.category,
        source: body.answer ? 'user' : 'pending_review',
      },
    });
    return { ...entry, tooShort: saysTooLittle(entry.question, entry.answer) };
  }

  /**
   * Delete a Q&A entry.
   */
  @Delete('qa/:id')
  @ApiOkResponse({ type: DeletedDto })
  async deleteQAEntry(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    await this.assertQAOwned(userId, id);
    await this.prisma.qAEntry.delete({ where: { id } });
    return { deleted: true };
  }
}

