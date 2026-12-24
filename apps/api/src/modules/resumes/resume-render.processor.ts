import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Job } from 'bullmq';
import { QUEUE_NAMES, ResumeRenderJobData } from '../queue/queue.constants';
import { ResumeRenderService } from './resume-render.service';

/** Renders resume PDFs. Runs only where a browser exists (worker/all): see disableBackgroundProcessors. */
@Processor(QUEUE_NAMES.RESUME_RENDER, { concurrency: 1 })
export class ResumeRenderProcessor extends WorkerHost {
  constructor(private readonly renderer: ResumeRenderService) {
    super();
  }

  async process(job: Job<ResumeRenderJobData>): Promise<string> {
    return this.renderer.render(job.data.userId, job.data.resumeId);
  }
}
