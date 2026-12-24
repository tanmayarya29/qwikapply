import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { GovJobsController } from './gov-jobs.controller';
import { GovJobsService } from './gov-jobs.service';

@Module({ imports: [NotificationsModule], controllers: [GovJobsController], providers: [GovJobsService] })
export class GovJobsModule {}
