import { Controller, Post, Body, Get, Param, Patch, Delete, Query, NotFoundException, BadRequestException } from '@nestjs/common';
import { isUserOnly } from '../../common/form-rules/user-only';
import { SupervisorAgent } from './core/supervisor';
import { JobMatcherAgent } from './specialized/job-matcher.agent';
import { ResumeTailorAgent } from './specialized/resume-tailor.agent';
import { QALearnerAgent } from './specialized/qa-learner.agent';
import { ApiOkResponse } from '@nestjs/swagger';
import { DeletedDto, QAEntryDto } from './dto/qa-response.dto';
import { PrismaService } from '../prisma/prisma.service';
import { saysTooLittle } from '../profile/answer-resolver';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  AnswerBatchDto, AnswerQuestionDto, AtsScoreDto, ExpandKeywordsDto, LearnCorrectionDto,
  RouteTaskDto, TailorResumeDto, UpdateQAEntryDto,
} from './dto/agents.dto';

@Controller('agents')
export class AgentsController {
  constructor(
    private readonly supervisor: SupervisorAgent,
    private readonly jobMatcher: JobMatcherAgent,
    private readonly resumeTailor: ResumeTailorAgent,
    private readonly qaLearner: QALearnerAgent,
    private readonly prisma: PrismaService,
  ) {}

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

