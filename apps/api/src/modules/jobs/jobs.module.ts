import { Module } from '@nestjs/common';
import { JobsService } from './jobs.service';
import { JobsController } from './jobs.controller';
import { SearchModule } from '../search/search.module';
import { ApplicationsModule } from '../applications/applications.module';

@Module({
  imports: [SearchModule, ApplicationsModule],
  controllers: [JobsController],
  providers: [JobsService],
  exports: [JobsService],
})
export class JobsModule {}

