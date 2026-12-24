import { Module } from '@nestjs/common';
import { OutreachModule } from '../outreach/outreach.module';
import { LinkedInConnectionsController } from './linkedin-connections.controller';
import { LinkedInConnectionsService } from './linkedin-connections.service';

@Module({ imports: [OutreachModule], controllers: [LinkedInConnectionsController], providers: [LinkedInConnectionsService] })
export class LinkedInConnectionsModule {}
