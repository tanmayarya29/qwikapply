import { Body, Controller, Delete, Get, HttpCode, Param, Put } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { PersonalAnswersDto, PersonalAnswersSavedDto, SavePersonalAnswersDto } from './dto/personal-answers.dto';
import { PersonalAnswersService } from './personal-answers.service';

@Controller('personal-answers')
export class PersonalAnswersController {
  constructor(private readonly answers: PersonalAnswersService) {}

  @Get()
  @ApiOkResponse({ type: PersonalAnswersDto })
  get(@CurrentUser('sub') userId: string) {
    return this.answers.get(userId);
  }

  @Put()
  @ApiOkResponse({ type: PersonalAnswersSavedDto })
  save(@CurrentUser('sub') userId: string, @Body() dto: SavePersonalAnswersDto) {
    return this.answers.save(userId, dto);
  }

  @Delete('exact/:id')
  @HttpCode(204)
  forgetExact(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.answers.forgetExact(userId, id);
  }

  @Delete()
  @HttpCode(204)
  forget(@CurrentUser('sub') userId: string) {
    return this.answers.forget(userId);
  }
}
