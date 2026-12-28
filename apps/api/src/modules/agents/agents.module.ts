import { Module } from '@nestjs/common';
import { BrowserModule } from '../browser/browser.module';
import { SupervisorAgent } from './core/supervisor';
import { JobMatcherAgent } from './specialized/job-matcher.agent';
import { ResumeTailorAgent } from './specialized/resume-tailor.agent';
import { QALearnerAgent } from './specialized/qa-learner.agent';
import { PageAnalyzerAgent } from './specialized/page-analyzer.agent';
import { FormFillerAgent } from './specialized/form-filler.agent';
import { GovApplyAgent } from './specialized/gov-apply.agent';
import { StatusCheckerAgent } from './specialized/status-checker.agent';
import { AgentsController } from './agents.controller';

import { PrismaModule } from '../prisma/prisma.module';
import { GmailModule } from '../gmail/gmail.module';
import { ResumesModule } from '../resumes/resumes.module';

@Module({
  imports: [BrowserModule, PrismaModule, GmailModule, ResumesModule],
  providers: [
    SupervisorAgent,
    JobMatcherAgent,
    ResumeTailorAgent,
    QALearnerAgent,
    PageAnalyzerAgent,
    FormFillerAgent,
    GovApplyAgent,
    StatusCheckerAgent,
  ],
  controllers: [AgentsController],
  exports: [
    SupervisorAgent,
    JobMatcherAgent,
    ResumeTailorAgent,
    QALearnerAgent,
    PageAnalyzerAgent,
    FormFillerAgent,
    GovApplyAgent,
    StatusCheckerAgent,
  ],
})
export class AgentsModule {}
