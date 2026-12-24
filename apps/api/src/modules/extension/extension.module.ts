import { Module } from '@nestjs/common';
import { AutopilotModule } from '../autopilot/autopilot.module';
import { MatchingModule } from '../matching/matching.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { EasyApplyController } from './easy-apply.controller';
import { EasyApplyService } from './easy-apply.service';
import { ExtensionController } from './extension.controller';
import { ExtensionDeviceGuard } from './extension-device.guard';
import { ExtensionDevicesService } from './extension-devices.service';
import { ExtensionTasksService } from './extension-tasks.service';

/** Browser-extension API: device linking + autofill answers + result reporting. Register in AppModule. */
@Module({
  imports: [NotificationsModule, AutopilotModule, MatchingModule],
  controllers: [ExtensionController, EasyApplyController],
  providers: [ExtensionDevicesService, ExtensionTasksService, EasyApplyService, ExtensionDeviceGuard],
})
export class ExtensionModule {}
