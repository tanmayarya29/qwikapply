import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { ExtensionDeviceGuard } from '../extension/extension-device.guard';
import { GovDocumentsModule } from '../gov-documents/gov-documents.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { GovApplyPlanService } from './gov-apply-plan.service';
import { GovJobsController, GovPlanExtensionController } from './gov-jobs.controller';
import { GovJobsService } from './gov-jobs.service';

@Module({
  imports: [NotificationsModule, GovDocumentsModule, AgentsModule],
  controllers: [GovJobsController, GovPlanExtensionController],
  providers: [GovJobsService, GovApplyPlanService, ExtensionDeviceGuard],
})
export class GovJobsModule {}
