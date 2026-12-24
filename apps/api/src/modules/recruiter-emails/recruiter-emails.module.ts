import { Module } from '@nestjs/common';
import { RecruiterEmailsController } from './recruiter-emails.controller';
import { RecruiterEmailsService } from './recruiter-emails.service';
import { RecruiterEmailSender } from './recruiter-email-sender';

@Module({ controllers: [RecruiterEmailsController], providers: [RecruiterEmailsService, RecruiterEmailSender] })
export class RecruiterEmailsModule {}
