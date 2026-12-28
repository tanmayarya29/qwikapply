import { Controller, Post, Body, Get, Param, Patch, Delete, Query, NotFoundException, BadRequestException } from '@nestjs/common';
import { isUserOnly } from '../../common/form-rules/user-only';
import { SupervisorAgent } from './core/supervisor';
import { JobMatcherAgent } from './specialized/job-matcher.agent';
import { ResumeTailorAgent } from './specialized/resume-tailor.agent';
import { QALearnerAgent } from './specialized/qa-learner.agent';
import { StatusCheckerAgent } from './specialized/status-checker.agent';
import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ClassifyEmailResponseDto, DeletedDto, QAEntryDto, SwarmLaneDto } from './dto/qa-response.dto';
import { AppStatus } from '../applications/statuses';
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
    const [settings, matchedCount, queuedAts, submittedToday, needsBrowser, openGov, inboxWaiting, siteApplying] = await Promise.all([
      this.prisma.autopilotSettings.findUnique({ where: { userId }, select: { paused: true, pausedAgents: true, linkedinApplyEnabled: true, linkedinHoldUntil: true } }),
      this.prisma.application.count({ where: { userId, status: AppStatus.MATCHED } }),
      this.prisma.application.count({ where: { userId, status: AppStatus.QUEUED } }),
      this.prisma.application.count({ where: { userId, appliedAt: { gte: dayAgo } } }),
      this.prisma.application.count({ where: { userId, status: AppStatus.NEEDS_INPUT, submitAttemptedAt: null } }),
      this.prisma.govJob.count({ where: { closesAt: { gte: now }, OR: [{ ownerId: null }, { ownerId: userId }] } }),
      this.prisma.inboxItem.count({ where: { userId, status: 'open' } }),
      this.prisma.siteApplying.findMany({ where: { userId }, select: { onAt: true, holdUntil: true } }),
    ]);
    const pausedAgents = settings?.pausedAgents ?? [];
    const liHeld = !!(settings?.linkedinHoldUntil && settings.linkedinHoldUntil > now);
    const anySiteOn = siteApplying.some((s) => !!s.onAt);
    const anySiteHeld = siteApplying.some((s) => s.holdUntil && s.holdUntil > now);
    return [
      { id: 'finder', name: 'Job finder', agent: 'JobMatcherAgent', mode: 'parallel', state: settings?.paused || pausedAgents.includes('finder') ? 'paused' : 'active', queued: matchedCount, completedToday: 0, detail: `${matchedCount} matched job(s) ready to evaluate.` },
      { id: 'ats', name: 'ATS applier pool', agent: 'OrchestratorService', mode: 'parallel', state: settings?.paused || pausedAgents.includes('applier') ? 'paused' : queuedAts > 0 ? 'active' : 'idle', queued: queuedAts, completedToday: submittedToday, detail: `${queuedAts} queued headless ATS job(s); ${submittedToday} sent in last 24h.` },
      { id: 'browser_linkedin', name: 'LinkedIn Easy Apply', agent: 'PageAnalyzerAgent', mode: 'sequential_tab', state: liHeld ? 'held' : settings?.paused || !settings?.linkedinApplyEnabled || pausedAgents.includes('linkedin') ? 'paused' : 'active', queued: needsBrowser, completedToday: 0, detail: liHeld ? 'Resting after a LinkedIn check or warning.' : 'One sequential tab per user; auto-advances on submit or unknown questions.' },
      { id: 'browser_sites', name: 'Job sites (Instahyre/Naukri/Foundit)', agent: 'PageAnalyzerAgent', mode: 'round_robin_tab', state: anySiteHeld && !anySiteOn ? 'held' : anySiteOn ? 'active' : 'idle', queued: 0, completedToday: 0, detail: anySiteOn ? 'Round-robin across connected sites in one tab.' : 'Enable a site under Job sites to run.' },
      { id: 'gov_hitl', name: 'Government jobs (HITL)', agent: 'GovApplyAgent', mode: 'guided_hitl', state: openGov > 0 ? 'active' : 'idle', queued: openGov, completedToday: 0, detail: `${openGov} open official posting(s); OTP, payment, and submit stay with you.` },
      { id: 'status_checker', name: 'Status checker', agent: 'StatusCheckerAgent', mode: 'email_sync', state: settings?.paused || pausedAgents.includes('mail') ? 'paused' : 'active', queued: inboxWaiting, completedToday: 0, detail: `${inboxWaiting} open Inbox item(s) waiting for review or confirmation.` },
    ];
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

