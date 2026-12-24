import { Module } from '@nestjs/common';
import { JobsService } from './jobs.service';
import { JobsController } from './jobs.controller';
import { ApplicationsModule } from '../applications/applications.module';
import { PersonalAnswersModule } from '../personal-answers/personal-answers.module';

@Module({
  imports: [ApplicationsModule, PersonalAnswersModule],
  controllers: [JobsController],
  providers: [JobsService],
  exports: [JobsService],
})
export class JobsModule {}

