import { Module } from '@nestjs/common';
import { AgentsModule } from '../agents/agents.module';
import { AtsModule } from '../ats/ats.module';
import { AutopilotModule } from '../autopilot/autopilot.module';
import { JobLeadsModule } from '../job-leads/job-leads.module';
import { MatchingModule } from '../matching/matching.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { InboxModule } from '../inbox/inbox.module';
import { JobSitesModule } from '../job-sites/job-sites.module';
import { JobsModule } from '../jobs/jobs.module';
import { ProfileModule } from '../profile/profile.module';
import { OutreachModule } from '../outreach/outreach.module';
import { EasyApplyController } from './easy-apply.controller';
import { EasyApplyService } from './easy-apply.service';
import { ExtensionController } from './extension.controller';
import { ExtensionDeviceGuard } from './extension-device.guard';
import { ExtensionDevicesService } from './extension-devices.service';
import { ExtensionTasksService } from './extension-tasks.service';
import { LinkedInCompanyApplyService } from './linkedin-company-apply.service';
import { LinkedInDiscoverService } from './linkedin-discover.service';
import { LinkedInReachService } from './linkedin-reach.service';
import { PageApplyService } from './page-apply.service';
import { SiteApplyController } from './site-apply.controller';
import { SiteApplyService } from './site-apply.service';

/** Browser-extension API: device linking + autofill answers + result reporting. Register in AppModule. */
import { PersonalAnswersModule } from '../personal-answers/personal-answers.module';

@Module({
  imports: [AgentsModule, PersonalAnswersModule, AtsModule, NotificationsModule, AutopilotModule, MatchingModule, JobLeadsModule, DiscoveryModule, JobsModule, JobSitesModule, InboxModule, OutreachModule, ProfileModule],
  controllers: [ExtensionController, EasyApplyController, SiteApplyController],
  providers: [ExtensionDevicesService, ExtensionTasksService, EasyApplyService, LinkedInDiscoverService, LinkedInCompanyApplyService, LinkedInReachService, PageApplyService, SiteApplyService, ExtensionDeviceGuard],
})
export class ExtensionModule {}
