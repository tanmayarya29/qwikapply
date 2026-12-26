import { Module } from '@nestjs/common';
import { NotificationsModule } from '../notifications/notifications.module';
import { OutreachModule } from '../outreach/outreach.module';
import { CompanyAddressFinder } from './company-address-finder';
import { RecruiterEmailsController } from './recruiter-emails.controller';
import { RecruiterEmailsService } from './recruiter-emails.service';
import { RecruiterEmailAutopilot } from './recruiter-email-autopilot';
import { RecruiterEmailSender } from './recruiter-email-sender';

@Module({ imports: [NotificationsModule, OutreachModule], controllers: [RecruiterEmailsController], providers: [RecruiterEmailsService, RecruiterEmailSender, RecruiterEmailAutopilot, CompanyAddressFinder] })
export class RecruiterEmailsModule {}
