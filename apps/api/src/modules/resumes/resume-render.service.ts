import { Injectable, Logger } from '@nestjs/common';
import { InjectQueue } from '@nestjs/bullmq';
import { Queue } from 'bullmq';
import { PrismaService } from '../prisma/prisma.service';
import { StorageService } from '../storage/storage.service';
import { BrowserService } from '../browser/browser.service';
import { QUEUE_NAMES, ResumeRenderJobData } from '../queue/queue.constants';
import { resolveRole, runsBackground } from '../../common/process-role';
import { toStructured } from './resume-structured';
import { renderResumeHtml } from './resume-template';

/** Where a resume's rendered PDF lives. Tailored versions use the documented resumes/<userId>/tailored/ path. */
export function renderedKey(userId: string, resumeId: string, type: string): string {
  return type === 'tailored' ? `resumes/${userId}/tailored/${resumeId}.pdf` : `resumes/${userId}/rendered/${resumeId}.pdf`;
}

@Injectable()
export class ResumeRenderService {
  private readonly logger = new Logger(ResumeRenderService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly storage: StorageService,
    private readonly browser: BrowserService,
    @InjectQueue(QUEUE_NAMES.RESUME_RENDER) private readonly queue: Queue,
  ) {}

  /**
   * Renders the resume's structured content to a PDF, stores it and records its key. Needs a browser, so call it
   * only in a process that has one (worker/all) or via `request`. Returns the object key.
   */
  async render(userId: string, resumeId: string): Promise<string> {
    const resume = await this.prisma.resume.findFirst({ where: { id: resumeId, userId } });
    if (!resume) throw new Error('Resume not found');
    const html = renderResumeHtml(toStructured(resume.contentJson));
    const pdf = await this.browser.renderPdf(html);
    const key = renderedKey(userId, resumeId, resume.type);
    await this.storage.uploadFile(key, pdf, 'application/pdf');
    await this.prisma.resume.update({ where: { id: resumeId }, data: { renderedFileKey: key, renderedAt: new Date() } });
    this.logger.log(`Rendered resume ${resumeId} (${pdf.length} bytes) -> ${key}`);
    return key;
  }

  /**
   * Renders now when this process has a browser (worker/all), otherwise hands the job to the worker.
   * Never throws: a render failure must not break the caller. Returns the key when rendered inline.
   */
  async request(userId: string, resumeId: string): Promise<string | null> {
    try {
      if (runsBackground(resolveRole())) return await this.render(userId, resumeId);
      await this.queue.add('render', { userId, resumeId } satisfies ResumeRenderJobData, {
        jobId: `render-${resumeId}-${Date.now()}`,
        removeOnComplete: true,
        removeOnFail: 100,
      });
    } catch (err: any) {
      this.logger.error(`Resume ${resumeId} could not be rendered (${err?.message ?? err}); the original file stays in use`);
    }
    return null;
  }
}
