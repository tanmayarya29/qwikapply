import { Module } from '@nestjs/common';
import { ResumesService } from './resumes.service';
import { ResumesController } from './resumes.controller';
import { ResumeRenderService } from './resume-render.service';
import { ResumeRenderProcessor } from './resume-render.processor';
import { TailoredUpkeepService } from './tailored-upkeep.service';
import { BrowserModule } from '../browser/browser.module';
import { QueueModule } from '../queue/queue.module';
import { MatchingModule } from '../matching/matching.module';

@Module({
  imports: [BrowserModule, QueueModule, MatchingModule],
  providers: [ResumesService, ResumeRenderService, ResumeRenderProcessor, TailoredUpkeepService],
  controllers: [ResumesController],
  exports: [ResumesService, ResumeRenderService],
})
export class ResumesModule {}
