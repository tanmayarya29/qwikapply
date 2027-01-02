import { Injectable } from '@nestjs/common';
import { LlmService, parseJsonLoose } from '../../llm/llm.service';
import { LlmError, LlmTask } from '../../llm/llm.types';
import { PrismaService } from '../../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { BaseAgent, AgentTool, AgentRunContext } from '../core/base-agent';
import { StorageService } from '../../storage/storage.service';
import { ResumeRenderService } from '../../resumes/resume-render.service';
import { checkGrounding, restoreFacts, toStructured } from '../../resumes/resume-structured';
import { describeSkills, keepWhatTheJobAsks, skillsAsked } from '../../resumes/job-skills';
import { repairBulletGrounding, describeRepair, GroundingRepairReport } from '../../resumes/resume-grounding';

export interface TailorResult {
  tailoredResume: any; // ResumeData JSON
  atsScore: number;
  deviationPercent: number;
  changes: string[];
  keywordsAdded: string[];
  warnings: string[];
  /** Set when the tailored version was discarded because it added things the master resume does not have. */
  groundingViolations?: string[];
  /** What the bullet-level grounding step repaired (reverted bullets, dropped skills ...). */
  groundingRepair?: GroundingRepairReport;
  /** Plain-English sentence for the timeline; empty when nothing was repaired. */
  repairNote?: string;
  /** How many of the skills the posting names the resume names too, and which it does not. */
  skillsNote?: string;
}

const MAX_DRAFTS = 3;

/** The resume a model sent: also inside code marks, or wrapped in one field as get_master_resume gives it. Null when there is none. */
export function readTailored(raw: unknown): Record<string, unknown> | null {
  let value = raw;
  try {
    for (let i = 0; i < 2 && typeof value === 'string'; i++) value = parseJsonLoose(value);
  } catch {
    return null;
  }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const all = value as Record<string, unknown>;
  for (const c of [all, all.content, all.resume, all.tailoredResume, all.resumeJson]) {
    if (!c || typeof c !== 'object' || Array.isArray(c)) continue;
    const s = toStructured(c);
    if (s.summary || s.experience.length || s.education.length) return c as Record<string, unknown>;
  }
  return null;
}

/**
 * Resume Tailoring Agent
 *
 * Responsibilities:
 * - Analyze JD and extract key requirements
 * - Modify resume to highlight relevant experience
 * - Stay within user-configured deviation percentage
 * - Ensure ATS compliance (no tables, images, fancy formatting)
 * - Calculate ATS match score
 * - NEVER fabricate experience — only rephrase and reorder
 */
@Injectable()
export class ResumeTailorAgent extends BaseAgent {
  protected task: LlmTask = 'resume_tailor';

  constructor(
    llm: LlmService,
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly renderer: ResumeRenderService,
  ) {
    super(llm, 'ResumeTailor');
  }

  protected getSystemPrompt(): string {
    return `You are the Resume Tailoring Agent for QwikApply.

CRITICAL RULES:
1. NEVER fabricate or invent experience, skills, or achievements
2. Only rephrase, reorder, and emphasize EXISTING content from the master resume
3. Stay within the maximum deviation percentage from the original
4. Keep the resume ATS-friendly:
   - Simple single-column layout
   - Standard section headings: Summary, Experience, Education, Skills
   - No tables, images, graphics, or fancy formatting
   - Use standard bullet points
5. Naturally incorporate keywords from the job description
6. Quantify achievements where the data exists in the original

When tailoring:
- Match the JD's language and terminology
- Reorder bullet points to lead with the most relevant ones
- Adjust the summary to align with the role
- Highlight matching skills prominently
- Keep every skill of the original and every bullet that names a tool or skill from the JD
- Add relevant keywords from JD into existing bullet points naturally

Deviation is calculated as: (number of changed words / total words) * 100
Keep this under the maxDeviation parameter.

Use the provided tools to fetch data and save results.`;
  }

  protected getTools(ctx: AgentRunContext): AgentTool[] {
    return [
      {
        declaration: {
          name: 'get_master_resume',
          description: 'Retrieve the current user\'s master resume as structured JSON.',
          parameters: { type: 'object', properties: {} },
        },
        execute: async () => this.getMasterResume(ctx.userId),
      },
      {
        declaration: {
          name: 'analyze_job_description',
          description: 'Extract key requirements, skills, and keywords from a job description.',
          parameters: {
            type: 'object',
            properties: {
              jobDescription: { type: 'string', description: 'Full job description text' },
            },
            required: ['jobDescription'],
          },
        },
        execute: async (args) => this.analyzeJD(args.jobDescription, ctx.userId),
      },
      {
        declaration: {
          name: 'save_tailored_resume',
          description: 'Save the tailored resume to the database for the current job.',
          parameters: {
            type: 'object',
            properties: {
              resumeJson: { type: 'string', description: 'Tailored resume as JSON string' },
              atsScore: { type: 'number' },
              deviationPct: { type: 'number' },
              changes: { type: 'array', items: { type: 'string' }, description: 'Short descriptions of the changes' },
            },
            required: ['resumeJson', 'atsScore', 'deviationPct'],
          },
        },
        execute: async (args) => {
          // Each draft costs quota: after a few rejected ones the original resume is used.
          const drafts = (ctx.drafts = (typeof ctx.drafts === 'number' ? ctx.drafts : 0) + 1);
          if (ctx.savedResumeId || drafts > MAX_DRAFTS) return { error: 'No more drafts are accepted. Do not call any tool again; reply with a short summary.' };
          const jobId = typeof ctx.jobId === 'string' ? ctx.jobId : undefined;
          const res = await this.saveTailoredResume({ ...args, userId: ctx.userId, jobId });
          if (res.savedId) {
            ctx.savedResumeId = res.savedId;
            ctx.groundingRepair = res.groundingRepair;
            ctx.skillsNote = res.skillsNote;
          }
          else if (res.groundingViolations) ctx.groundingViolations = res.groundingViolations;
          return res;
        },
      },
    ];
  }

  // ---- Tool implementations ----

  private async getMasterResume(userId: string) {
    const resume = await this.prisma.resume.findFirst({
      where: { userId, type: 'master' },
      orderBy: { createdAt: 'desc' },
    });
    if (!resume) return { error: 'No master resume found. Upload one first.' };
    return { id: resume.id, content: resume.contentJson, rawText: resume.rawText };
  }

  private async analyzeJD(jobDescription: string, userId?: string) {
    return this.llm.generateJSON<{
      title: string;
      requiredSkills: string[];
      preferredSkills: string[];
      experienceLevel: string;
      keywords: string[];
      responsibilities: string[];
    }>(
      'jd_analysis',
      `You are a job description analyzer. Extract structured data from job descriptions.
Return JSON with: title, requiredSkills[], preferredSkills[], experienceLevel, keywords[], responsibilities[]`,
      jobDescription,
      {
        type: 'object',
        properties: {
          title: { type: 'string' },
          requiredSkills: { type: 'array', items: { type: 'string' } },
          preferredSkills: { type: 'array', items: { type: 'string' } },
          experienceLevel: { type: 'string' },
          keywords: { type: 'array', items: { type: 'string' } },
          responsibilities: { type: 'array', items: { type: 'string' } },
        },
        required: ['title', 'requiredSkills', 'preferredSkills', 'experienceLevel', 'keywords', 'responsibilities'],
      },
      { userId },
    );
  }

  private async saveTailoredResume(args: any) {
    const jobId: string | undefined = args.jobId;
    let customName = `Tailored — ${new Date().toISOString().split('T')[0]}`;
    let jobText = '';

    if (jobId) {
      try {
        const job = await this.prisma.jobListing.findUnique({
          where: { id: jobId },
          include: { company: true },
        });
        if (job) {
          customName = `Tailored - ${job.company?.name || 'Unknown'} - ${job.title}`;
          jobText = `${job.title}\n${job.description ?? ''}`;
        }
      } catch {
        // Fallback
      }
    }

    let tailoredContent: unknown = readTailored(args.resumeJson);
    if (!tailoredContent) {
      this.logger.warn('Tailored resume could not be read; asked for it again');
      return {
        savedId: undefined as string | undefined,
        atsScore: undefined as number | null | undefined,
        deviation: undefined as number | null | undefined,
        groundingViolations: undefined as string[] | undefined,
        skillsNote: undefined as string | undefined,
        error: 'Rejected: resumeJson could not be read as a resume. Send the complete resume as valid JSON, with the same top-level fields as "content" from get_master_resume.',
      };
    }
    // Grounding guard: a tailored version may rephrase and reorder but never add employers, titles, degrees,
    // schools, dates or certifications. If it does, discard it: the application keeps the original resume.
    const master = await this.prisma.resume.findFirst({
      where: { userId: args.userId, type: 'master' },
      orderBy: { createdAt: 'desc' },
      select: { contentJson: true },
    });
    let groundingRepair: GroundingRepairReport | undefined;
    if (master) {
      tailoredContent = restoreFacts(master.contentJson, tailoredContent);
      const grounding = checkGrounding(master.contentJson, tailoredContent);
      if (!grounding.ok) {
        this.logger.warn(`Discarded tailored resume (not grounded in the master): ${grounding.violations.join('; ')}`);
        return {
          savedId: undefined as string | undefined,
          atsScore: undefined as number | null | undefined,
          deviation: undefined as number | null | undefined,
          groundingViolations: grounding.violations,
          skillsNote: undefined as string | undefined,
          error: `Rejected: the tailored resume adds details not in the master resume (${grounding.violations.slice(0, 5).join('; ')}). Only rephrase and reorder existing content.`,
        };
      }
      // Repair claims added inside bullets, the summary and the skills list (revert to the original wording).
      const repaired = await repairBulletGrounding(this.llm, master.contentJson, tailoredContent, { userId: args.userId });
      tailoredContent = keepWhatTheJobAsks(master.contentJson, repaired.content, jobText);
      groundingRepair = repaired.report;
      args = { ...args, resumeJson: JSON.stringify(tailoredContent) };
      const note = describeRepair(groundingRepair);
      if (note) this.logger.warn(`Tailored resume repaired: ${note}`);
    }

    // Counted, not taken from the model, which tends to praise its own work.
    const skills = skillsAsked(jobText, tailoredContent);
    const resume = await this.prisma.resume.create({
      data: {
        userId: args.userId,
        type: 'tailored', // Keep as 'tailored' so it doesn't clutter general repository
        name: customName,
        contentJson: tailoredContent as Prisma.InputJsonValue,
        atsScore: skills.asked.length ? Math.round((100 * skills.named.length) / skills.asked.length) : null,
        deviationPct: args.deviationPct,
        targetJobId: jobId || null,
      },
    });

    // Save tailored resume version to S3 (MinIO)
    try {
      const buffer = Buffer.from(args.resumeJson, 'utf-8');
      const objectName = `resumes/${args.userId}/${resume.id}.json`;
      const fileUrl = await this.storage.uploadFile(objectName, buffer, 'application/json');
      
      // Update fileUrl in the database
      await this.prisma.resume.update({
        where: { id: resume.id },
        data: { fileUrl },
      });
      this.logger.log(`Tailored resume successfully uploaded to S3: ${fileUrl}`);
    } catch (err: any) {
      this.logger.error(`Failed to upload tailored resume version to S3: ${err.message}`);
    }

    // Render the PDF now so the apply run can upload it. Never blocks: on failure the original file is used.
    await this.renderer.request(args.userId, resume.id);

    return { skillsNote: describeSkills(skills), groundingRepair, savedId: resume.id as string | undefined, atsScore: resume.atsScore, deviation: resume.deviationPct, groundingViolations: undefined as string[] | undefined, error: undefined as string | undefined };
  }

  // ---- Public API ----

  /**
   * Tailor a resume for a specific job description.
   */
  async tailorForJob(userId: string, jobId: string, jobDescription: string, maxDeviation = 20): Promise<TailorResult & { savedId?: string }> {
    const ctx: AgentRunContext = { userId, jobId, maxDeviation };

    const result = await this.run(
      `Tailor the user's master resume for this job description. Maximum allowed deviation: ${maxDeviation}%.
      
JOB DESCRIPTION:
${jobDescription}

Steps:
1. Get the master resume using get_master_resume
2. Analyze the job description using analyze_job_description  
3. Create a tailored version that matches the JD while staying within ${maxDeviation}% deviation
4. Calculate the ATS score (keyword match percentage)
5. Save the result using save_tailored_resume
6. Return a summary of changes made`,
      ctx,
    );

    // A version saved before the last answer failed is as good as any.
    if (!result.success && !ctx.savedResumeId) {
      if (result.cause instanceof LlmError) throw result.cause;
      throw new Error(`Resume tailoring failed: ${result.error}`);
    }

    const output = (result.output || {}) as TailorResult;
    let savedId: string | undefined = typeof ctx.savedResumeId === 'string' ? ctx.savedResumeId : undefined;
    let groundingViolations: string[] | undefined = Array.isArray(ctx.groundingViolations) ? (ctx.groundingViolations as string[]) : undefined;
    let groundingRepair = ctx.groundingRepair as GroundingRepairReport | undefined;
    let skillsNote = typeof ctx.skillsNote === 'string' ? ctx.skillsNote : undefined;

    if (!savedId && output && output.tailoredResume) {
      const res = await this.saveTailoredResume({
        userId,
        jobId,
        resumeJson: typeof output.tailoredResume === 'string' ? output.tailoredResume : JSON.stringify(output.tailoredResume),
        atsScore: output.atsScore || 85,
        deviationPct: output.deviationPercent || 15,
      });
      savedId = res.savedId;
      groundingViolations = res.groundingViolations ?? groundingViolations;
      groundingRepair = res.groundingRepair;
      skillsNote = res.skillsNote;
    }

    return {
      ...output,
      savedId,
      ...(savedId && skillsNote ? { skillsNote } : {}),
      ...(savedId && groundingRepair ? { groundingRepair, repairNote: describeRepair(groundingRepair) } : {}),
      ...(savedId ? {} : { groundingViolations }),
    };
  }

  /**
   * Calculate ATS score for a resume against a job description.
   * Quick scoring without full tailoring.
   */
  async scoreATS(
    resumeText: string,
    jobDescription: string,
    userId?: string,
  ): Promise<{ score: number; missingKeywords: string[]; matchedKeywords: string[] }> {
    return this.llm.generateJSON(
      'ats_score',
      `You are an ATS scoring engine. Compare a resume against a job description.
Calculate a match score 0-100 based on keyword overlap, skills match, and experience alignment.
Return JSON: { "score": number, "missingKeywords": string[], "matchedKeywords": string[] }`,
      `RESUME:\n${resumeText}\n\nJOB DESCRIPTION:\n${jobDescription}`,
      {
        type: 'object',
        properties: {
          score: { type: 'number' },
          missingKeywords: { type: 'array', items: { type: 'string' } },
          matchedKeywords: { type: 'array', items: { type: 'string' } },
        },
        required: ['score', 'missingKeywords', 'matchedKeywords'],
      },
      { userId },
    );
  }
}
