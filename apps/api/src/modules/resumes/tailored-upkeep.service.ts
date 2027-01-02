import { Injectable, Logger } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { Prisma } from '@prisma/client';
import { EphemeralStoreService } from '../../common/ephemeral/ephemeral-store.service';
import { runScheduled } from '../../common/scheduled/scheduled-job';
import { PrismaService } from '../prisma/prisma.service';
import { keepWhatTheJobAsks, skillsAsked } from './job-skills';
import { ResumeRenderService } from './resume-render.service';

/** Versions tailored before this may have lost skills that the posting asks for. */
export const KEEPS_SKILLS_SINCE = new Date('2027-01-02T15:45:00Z');
const PER_RUN = 20;

/** Puts back what earlier tailored resumes lost, for applications that have not gone out. Needs no AI. */
@Injectable()
export class TailoredUpkeepService {
  private readonly logger = new Logger(TailoredUpkeepService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly ephemeral: EphemeralStoreService,
    private readonly renderer: ResumeRenderService,
  ) {}

  @Cron('2-59/10 * * * *')
  async run(): Promise<void> {
    await runScheduled({ prisma: this.prisma, ephemeral: this.ephemeral, logger: this.logger }, 'tailored-resume-upkeep', 9 * 60, () => this.runOnce());
  }

  async runOnce(): Promise<number> {
    const rows = await this.prisma.resume.findMany({
      where: {
        type: 'tailored',
        updatedAt: { lt: KEEPS_SKILLS_SINCE },
        targetJob: { isNot: null },
        applications: { some: { submitAttemptedAt: null, status: { in: ['matched', 'needs_input'] }, archivedAt: null } },
      },
      orderBy: { createdAt: 'desc' },
      take: PER_RUN,
      select: { id: true, userId: true, contentJson: true, targetJob: { select: { title: true, description: true } } },
    });
    for (const r of rows) {
      const own = await this.prisma.resume.findFirst({ where: { userId: r.userId, type: 'master' }, orderBy: { createdAt: 'desc' }, select: { contentJson: true } });
      const job = `${r.targetJob!.title}\n${r.targetJob!.description ?? ''}`;
      const content = own ? keepWhatTheJobAsks(own.contentJson, r.contentJson, job) : r.contentJson;
      const { asked, named } = skillsAsked(job, content);
      // Also moves updatedAt, so each is taken once.
      await this.prisma.resume.update({
        where: { id: r.id },
        data: { contentJson: content as Prisma.InputJsonValue, atsScore: asked.length ? Math.round((100 * named.length) / asked.length) : null },
      });
      if (own) await this.renderer.request(r.userId, r.id);
    }
    if (rows.length) this.logger.log(`Put the wanted skills back in ${rows.length} tailored resumes`);
    return rows.length;
  }
}
