import { Module } from '@nestjs/common';
import { AutopilotModule } from '../autopilot/autopilot.module';
import { MatchingModule } from '../matching/matching.module';
import { InboxModule } from '../inbox/inbox.module';
import { NotificationsModule } from '../notifications/notifications.module';
import { ParkingService } from '../automation/parking.service';
import { ExtensionController } from './extension.controller';
import { ExtensionDeviceGuard } from './extension-device.guard';
import { ExtensionDevicesService } from './extension-devices.service';
import { ExtensionScanService } from './extension-scan.service';
import { ExtensionTasksService } from './extension-tasks.service';

/** Browser-extension API: device linking + autofill answers + result reporting. Register in AppModule. */
@Module({
  imports: [NotificationsModule, AutopilotModule, InboxModule, MatchingModule],
  controllers: [ExtensionController],
  providers: [ExtensionDevicesService, ExtensionTasksService, ExtensionScanService, ExtensionDeviceGuard, ParkingService],
})
export class ExtensionModule {}
