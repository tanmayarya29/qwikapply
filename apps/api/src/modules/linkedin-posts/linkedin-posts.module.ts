import { Module } from '@nestjs/common';
import { OutreachModule } from '../outreach/outreach.module';
import { LinkedInPostsController } from './linkedin-posts.controller';
import { LinkedInPostsService } from './linkedin-posts.service';

@Module({ imports: [OutreachModule], controllers: [LinkedInPostsController], providers: [LinkedInPostsService] })
export class LinkedInPostsModule {}
