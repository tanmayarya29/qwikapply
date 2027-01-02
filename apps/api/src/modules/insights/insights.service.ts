import { BadRequestException, Injectable, NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { LlmService } from '../llm/llm.service';
import type { JsonSchema } from '../llm/llm.types';
import { computeInsights, InsightApp } from './insights.math';

export const INTERVIEW_PREP = 'interview_prep';
export const FOLLOW_UP = 'follow_up';
/** Statuses for which a follow-up email makes sense (the application actually went out). */
export const FOLLOW_UP_STATUSES = ['submitted', 'applied', 'screening', 'interviewing'];
const DAY = 86_400_000;

const PREP_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    questions: {
      type: 'array',
      items: {
        type: 'object',
        properties: { question: { type: 'string' }, why: { type: 'string' }, answerOutline: { type: 'string' } },
        required: ['question', 'why', 'answerOutline'],
      },
    },
    topicsToReview: { type: 'array', items: { type: 'string' } },
    companyNotes: { type: 'array', items: { type: 'string' } },
  },
  required: ['questions', 'topicsToReview', 'companyNotes'],
};

const FOLLOW_SCHEMA: JsonSchema = {
  type: 'object',
  properties: { subject: { type: 'string' }, body: { type: 'string' } },
  required: ['subject', 'body'],
};

export const PREP_SYSTEM = `You are an interview coach. Produce interview preparation for ONE candidate and ONE job.
Rules:
- Return 8 to 12 questions mixing behavioral and role-specific ones, grounded in the job description.
- "answerOutline" must draw ONLY on experience, projects, skills and facts present in the candidate resume provided. NEVER invent employers, titles, metrics, technologies, dates or achievements. If the resume has nothing relevant to a question, say in the outline which real experience is closest, or that the candidate should prepare an honest example, without making one up.
- "why" explains briefly why the interviewer would ask it.
- "topicsToReview": concrete topics/technologies from the job description worth revising.
- "companyNotes": only facts supplied in the company data; if none are supplied, give generic research prompts (e.g. "Review the company's recent product announcements"), never fabricated facts.
Return JSON only.`;

export const FOLLOW_UP_SYSTEM = `You write short, polite follow-up emails from a job candidate to a recruiter or hiring team.
Rules:
- 80 to 140 words, plain text, warm and professional, no pressure.
- Mention the exact job title, company name and the date the candidate applied; reaffirm interest and offer to provide anything further.
- Do NOT invent names, interview events, referrals, achievements or facts. Address the greeting to "Hiring Team" (no invented recipient name). Sign off with the candidate name provided.
- "subject" is a concise subject line. Return JSON only.`;

@Injectable()
export class InsightsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
  ) {}

  private async ownApp(userId: string, id: string) {
    const app = await this.prisma.application.findFirst({
      where: { id, userId },
      include: { job: { include: { company: true } }, resume: true, user: { select: { name: true } } },
    });
    if (!app) throw new NotFoundException('Application not found');
    return app;
  }

  private async cached(applicationId: string, kind: string) {
    return this.prisma.insightDoc.findUnique({ where: { applicationId_kind: { applicationId, kind } } });
  }

  private async save(userId: string, applicationId: string, kind: string, content: object) {
    const json = content as Prisma.InputJsonValue;
    await this.prisma.insightDoc.upsert({
      where: { applicationId_kind: { applicationId, kind } },
      create: { userId, applicationId, kind, content: json },
      update: { content: json },
    });
  }

  async getPrep(userId: string, id: string) {
    await this.ownApp(userId, id);
    const doc = await this.cached(id, INTERVIEW_PREP);
    if (!doc) throw new NotFoundException('No interview prep generated yet');
    return doc.content;
  }

  async generatePrep(userId: string, id: string, refresh = false) {
    const app = await this.ownApp(userId, id);
    if (!refresh) {
      const doc = await this.cached(id, INTERVIEW_PREP);
      if (doc) return doc.content;
    }
    const resume =
      app.resume ??
      (await this.prisma.resume.findFirst({ where: { userId, type: 'master' }, orderBy: { updatedAt: 'desc' } }));
    const resumeText = resume ? JSON.stringify(resume.contentJson).slice(0, 12000) : '';
    const c = app.job.company;
    const user = [
      `JOB TITLE: ${app.job.title}`,
      `COMPANY: ${c?.name ?? 'Unknown'}`,
      `JOB DESCRIPTION:\n${(app.job.description || '').slice(0, 8000)}`,
      `COMPANY DATA: ${JSON.stringify({ industry: c?.industry, size: c?.size, description: c?.description, headquarters: c?.headquarters, fundingStage: c?.fundingStage }).slice(0, 1500)}`,
      `CANDIDATE RESUME (the only source of candidate facts):\n${resumeText || '(no resume on file; keep answerOutlines generic and say so)'}`,
    ].join('\n\n');

    const out = await this.llm.generateJSON<{ questions: any[]; topicsToReview: string[]; companyNotes: string[] }>(
      'draft', PREP_SYSTEM, user, PREP_SCHEMA, { userId },
    );
    const doc = {
      questions: (out.questions ?? []).slice(0, 12).map((q) => ({
        question: String(q.question ?? ''),
        why: String(q.why ?? ''),
        answerOutline: String(q.answerOutline ?? ''),
      })),
      topicsToReview: (out.topicsToReview ?? []).map(String),
      companyNotes: (out.companyNotes ?? []).map(String),
      generatedAt: new Date().toISOString(),
    };
    await this.save(userId, id, INTERVIEW_PREP, doc);
    return doc;
  }

  async getFollowUp(userId: string, id: string) {
    await this.ownApp(userId, id);
    const doc = await this.cached(id, FOLLOW_UP);
    if (!doc) throw new NotFoundException('No follow-up drafted yet');
    return doc.content;
  }

  /** Draft only: this system never sends email. */
  async generateFollowUp(userId: string, id: string, refresh = false) {
    const app = await this.ownApp(userId, id);
    if (!FOLLOW_UP_STATUSES.includes((app.status || '').toLowerCase())) {
      throw new BadRequestException('Follow-up drafts are only available for applications you have submitted');
    }
    if (!refresh) {
      const doc = await this.cached(id, FOLLOW_UP);
      if (doc) return doc.content;
    }
    const applied = app.appliedAt ?? app.updatedAt;
    const sendAfter = new Date(applied.getTime() + 7 * DAY).toISOString();
    const user = [
      `JOB TITLE: ${app.job.title}`,
      `COMPANY: ${app.job.company?.name ?? 'the company'}`,
      `DATE APPLIED: ${applied.toISOString().slice(0, 10)}`,
      `CANDIDATE NAME: ${app.user?.name ?? ''}`,
    ].join('\n');
    const out = await this.llm.generateJSON<{ subject: string; body: string }>(
      'draft', FOLLOW_UP_SYSTEM, user, FOLLOW_SCHEMA, { userId },
    );
    const doc = { subject: String(out.subject ?? ''), body: String(out.body ?? ''), sendAfter };
    await this.save(userId, id, FOLLOW_UP, doc);
    return doc;
  }

  async getInsights(userId: string) {
    const rows = await this.prisma.application.findMany({
      where: { userId, archivedAt: null },
      include: {
        job: { select: { platform: true, company: { select: { name: true } } } },
        resume: { select: { name: true } },
        timeline: { select: { status: true, createdAt: true } },
      },
    });
    const apps: InsightApp[] = rows.map((r) => ({
      status: r.status,
      appliedAt: r.appliedAt,
      submitAttemptedAt: r.submitAttemptedAt,
      lastError: r.lastError,
      updatedAt: r.updatedAt,
      resumeId: r.resumeId,
      resumeName: r.resume?.name ?? null,
      platform: r.job?.platform ?? null,
      company: r.job?.company?.name ?? null,
      timeline: r.timeline,
    }));
    return computeInsights(apps);
  }
}
