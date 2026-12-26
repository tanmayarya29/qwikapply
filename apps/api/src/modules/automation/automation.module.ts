import { Module } from "@nestjs/common";
import { BrowserModule } from "../browser/browser.module";
import { AgentsModule } from "../agents/agents.module";
import { OrchestratorService } from "./orchestrator.service";
import { AutomationController } from "./automation.controller";
import { QueueModule } from "../queue/queue.module";
import { ApplicationsModule } from "../applications/applications.module";
import { AutomationProcessor } from "./automation.processor";
import { KnowledgeService } from "./knowledge.service";
import { PrismaModule } from "../prisma/prisma.module";
import { DiscoveredQuestionsService } from "./discovered-questions.service";
import { JobApplicationPatternService } from "./job-application-pattern.service";
import { ModalDecisionService } from "./modal-decision.service";
import { AtsModule } from "../ats/ats.module";
import { TelegramInboxModule } from '../telegram-inbox/telegram-inbox.module';
import { InboxModule } from "../inbox/inbox.module";
import { NotificationsModule } from "../notifications/notifications.module";
import { ProfileModule } from "../profile/profile.module";
import { PersonalAnswersModule } from "../personal-answers/personal-answers.module";
import { HumanCheckService } from './human-check.service';
import { AtsRunnerService } from "./ats-runner.service";
import { ParkingService } from "./parking.service";
import { SubmitGateService } from "./submit-gate.service";
import { OpenQuestionsService } from './open-questions.service';
import { InboxResumeService } from "./inbox-resume.service";
import { AutopilotSchedulerService } from "./autopilot-scheduler.service";

@Module({
  imports: [
    BrowserModule,
    AgentsModule,
    QueueModule,
    PrismaModule,
    ApplicationsModule,
    AtsModule,
    InboxModule,
    TelegramInboxModule,
    NotificationsModule,
    ProfileModule,
    PersonalAnswersModule,
  ],
  providers: [
    OrchestratorService,
    AutomationProcessor,
    KnowledgeService,
    DiscoveredQuestionsService,
    JobApplicationPatternService,
    ModalDecisionService,
    AtsRunnerService,
    HumanCheckService,
    ParkingService,
    SubmitGateService,
    InboxResumeService,
    OpenQuestionsService,
    AutopilotSchedulerService,
  ],
  controllers: [AutomationController],
  exports: [
    OrchestratorService,
    KnowledgeService,
    DiscoveredQuestionsService,
    JobApplicationPatternService,
    ModalDecisionService,
  ],
})
export class AutomationModule {}
