import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service';
import { Prisma } from '@prisma/client';
import { LlmService } from '../llm/llm.service';
import { JsonSchema } from '../llm/llm.types';
import { StorageService } from '../storage/storage.service';
import * as path from 'path';
import { ResumeRenderService } from './resume-render.service';
import { StructuredResumeDto } from './dto/resume.dto';
import { parseResumeText } from './resume-text-parser';
import { fromStructured, StructuredResume, toStructured } from './resume-structured';

const ns = { type: ['string', 'null'] };
const RESUME_SCHEMA: JsonSchema = {
  type: 'object',
  properties: {
    personalInfo: {
      type: 'object',
      properties: { name: ns, email: ns, phone: ns, location: ns, linkedin: ns, github: ns, website: ns },
    },
    summary: ns,
    experience: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          company: ns, role: ns, location: ns, startDate: ns, endDate: ns,
          bullets: { type: 'array', items: { type: 'string' } },
        },
      },
    },
    education: {
      type: 'array',
      items: {
        type: 'object',
        properties: { institution: ns, degree: ns, field: ns, startDate: ns, endDate: ns, gpa: ns },
      },
    },
    skills: { type: 'array', items: { type: 'string' } },
  },
  required: ['personalInfo', 'summary', 'experience', 'education', 'skills'],
};

// eslint-disable-next-line @typescript-eslint/no-require-imports
const pdfParse = require('pdf-parse');

@Injectable()
export class ResumesService {
  private readonly logger = new Logger(ResumesService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly llm: LlmService,
    private readonly storage: StorageService,
    private readonly renderer: ResumeRenderService,
  ) {}

  async uploadAndParse(userId: string, file: Express.Multer.File | undefined) {
    if (!file) {
      throw new BadRequestException('A resume file (PDF, DOCX or TXT, max 10MB) is required in the "file" field');
    }
    this.logger.log(`Parsing resume for user ${userId}: ${file.originalname}`);

    let rawText = '';

    // Extract text based on file type
    if (file.mimetype === 'application/pdf') {
      const parsed = await pdfParse(file.buffer);
      rawText = parsed.text;
    } else if (
      file.mimetype === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
    ) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mammoth = require('mammoth');
      const result = await mammoth.extractRawText({ buffer: file.buffer });
      rawText = result.value;
    } else {
      rawText = file.buffer.toString('utf-8');
    }

    // Read by plain rules first, so the resume is usable even when no AI provider is set up.
    const contentJson = { ...parseResumeText(rawText), _rawText: rawText, _parseStatus: 'rules' };

    const resume = await this.prisma.resume.create({
      data: {
        userId,
        type: 'master',
        name: file.originalname,
        contentJson: contentJson as unknown as Prisma.InputJsonObject,
        rawText,
      },
    });

    // Keep the original file so it can be uploaded to application forms (fileUrl holds the object KEY)
    try {
      const ext = (path.extname(file.originalname).replace('.', '').toLowerCase() || 'bin').replace(/[^a-z0-9]/g, '') || 'bin';
      const key = `resumes/${userId}/${resume.id}/original.${ext}`;
      await this.storage.uploadBuffer(key, file.buffer, file.mimetype || 'application/octet-stream');
      await this.prisma.resume.update({ where: { id: resume.id }, data: { fileUrl: key } });
    } catch (err: any) {
      this.logger.error(`Failed to store original resume file: ${err.message}`);
    }

    // Auto-enrich on upload
    try {
      return await this.enrich(userId, resume.id);
    } catch (err) {
      this.logger.warn(`AI could not read the resume, keeping the rules result: ${(err as Error).message}`);
      return this.findOwned(userId, resume.id);
    }
  }

  async findByUser(userId: string) {
    return this.prisma.resume.findMany({
      where: { userId },
      include: {
        targetJob: {
          include: {
            company: true,
          },
        },
      },
      orderBy: { createdAt: 'desc' },
    });
  }

  /** Loads a resume only if it belongs to the user. */
  private async findOwned(userId: string, id: string) {
    const resume = await this.prisma.resume.findFirst({ where: { id, userId } });
    if (!resume) throw new NotFoundException('Resume not found');
    return resume;
  }

  async findById(userId: string, id: string) {
    return this.findOwned(userId, id);
  }

  async update(userId: string, id: string, data: { contentJson?: unknown; name?: string }) {
    await this.findOwned(userId, id);
    return this.prisma.resume.update({
      where: { id },
      data: {
        contentJson: data.contentJson !== undefined ? (data.contentJson as Prisma.InputJsonValue) : undefined,
        name: data.name,
      },
    });
  }

  /** The resume in the editor's shape. */
  async getStructured(userId: string, id: string) {
    const resume = await this.findOwned(userId, id);
    return { id: resume.id, name: resume.name, type: resume.type, renderedAt: resume.renderedAt, structured: toStructured(resume.contentJson) };
  }

  /** Saves the editor's content and re-renders the PDF (inline where there is a browser, else via the worker). */
  async saveStructured(userId: string, id: string, dto: StructuredResumeDto) {
    const resume = await this.findOwned(userId, id);
    const content = fromStructured(dto as StructuredResume, resume.contentJson);
    await this.prisma.resume.update({ where: { id }, data: { contentJson: content as Prisma.InputJsonValue } });
    const key = await this.renderer.request(userId, id);
    return { id, structured: toStructured(content), rendered: key !== null, renderQueued: key === null };
  }

  /** Short-lived download link: a tailored version's rendered PDF, or a master's original upload (rendered PDF if it has no original). */
  async getFileUrl(userId: string, id: string) {
    const resume = await this.findOwned(userId, id);
    const original = resume.fileUrl && !/^https?:/i.test(resume.fileUrl) && /\.(pdf|docx?)$/i.test(resume.fileUrl) ? resume.fileUrl : null;
    const key = resume.type === 'tailored' ? (resume.renderedFileKey ?? original) : (original ?? resume.renderedFileKey);
    if (!key) throw new NotFoundException('This resume has no file yet');
    const expiresIn = 600;
    const url = await this.storage.getPresignedUrl(key, expiresIn);
    return { url, expiresIn, source: key === resume.renderedFileKey ? 'rendered' : 'original', fileName: `${resume.name.replace(/[^\w.\- ]+/g, '_')}.${key.split('.').pop()}` };
  }

  async enrich(userId: string, id: string) {
    const resume = await this.findOwned(userId, id);
    if (!resume.rawText) throw new BadRequestException('Resume has no text to enrich');

    this.logger.log(`Enriching resume ${id} with AI...`);

    const systemPrompt = `You are an expert resume parser. Transform the following raw resume text into a structured JSON object.
FIELDS:
- personalInfo: { name, email, phone, location, linkedin, github, website }
- summary: A professional summary (string)
- experience: Array of { company, role, location, startDate, endDate, bullets: string[] }
- education: Array of { institution, degree, field, startDate, endDate, gpa }
- skills: Array of strings`;

    const userMessage = `RAW TEXT:\n${resume.rawText}\n\nReturn ONLY the JSON.`;

    const enrichedContent = await this.llm.generateJSON<any>('resume_parse', systemPrompt, userMessage, RESUME_SCHEMA, { userId });

    return this.prisma.resume.update({
      where: { id },
      data: {
        contentJson: {
          ...(enrichedContent as object),
          _rawText: resume.rawText,
          _parseStatus: 'completed',
          _lastEnriched: new Date().toISOString(),
        },
      },
    });
  }

  async cloneResume(userId: string, id: string, customName?: string) {
    const resume = await this.findOwned(userId, id);

    return this.prisma.resume.create({
      data: {
        userId,
        type: 'master', // Save as master to show in primary list
        name: customName || `Saved Tailored - ${resume.name}`,
        contentJson: (resume.contentJson ?? {}) as Prisma.InputJsonValue,
        rawText: resume.rawText,
        atsScore: resume.atsScore,
        deviationPct: resume.deviationPct,
      },
    });
  }

  async delete(userId: string, id: string) {
    await this.findOwned(userId, id);
    return this.prisma.resume.delete({ where: { id } });
  }
}
