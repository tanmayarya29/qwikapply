import { Module } from '@nestjs/common';
import { PersonalAnswersModule } from '../personal-answers/personal-answers.module';
import { InboxController } from './inbox.controller';
import { InboxService } from './inbox.service';

@Module({
  imports: [PersonalAnswersModule],
  controllers: [InboxController],
  providers: [InboxService],
  exports: [InboxService],
})
export class InboxModule {}
