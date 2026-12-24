import { Module } from '@nestjs/common';
import { PersonalAnswersController } from './personal-answers.controller';
import { PersonalAnswersService } from './personal-answers.service';

@Module({
  controllers: [PersonalAnswersController],
  providers: [PersonalAnswersService],
  exports: [PersonalAnswersService],
})
export class PersonalAnswersModule {}
