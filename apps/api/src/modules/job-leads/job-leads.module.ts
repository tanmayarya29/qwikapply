import { Module } from '@nestjs/common';
import { JobLeadsController } from './job-leads.controller';
import { JobLeadsService } from './job-leads.service';

@Module({ controllers: [JobLeadsController], providers: [JobLeadsService] })
export class JobLeadsModule {}
