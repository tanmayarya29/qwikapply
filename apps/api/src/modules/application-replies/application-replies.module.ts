import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { ApplicationRepliesService } from './application-replies.service';

@Module({ imports: [NotificationsModule], providers: [ApplicationRepliesService] })
export class ApplicationRepliesModule {}
