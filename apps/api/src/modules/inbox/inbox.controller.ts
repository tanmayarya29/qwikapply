import { ApiOkResponse } from '@nestjs/swagger';
import { InboxQuestionGroupDto, InboxQuestionsAnsweredDto, InboxAnswerResultDto, InboxCountsDto, InboxItemRecordDto, InboxPageDto } from './dto/inbox-response.dto';
import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AnswerInboxItemDto, AnswerQuestionsDto, ListInboxQueryDto } from './dto/inbox.dto';
import { InboxService } from './inbox.service';

@Controller('inbox')
export class InboxController {
  constructor(private readonly inbox: InboxService) {}

  @Get()
  @ApiOkResponse({ type: InboxPageDto })
  list(@CurrentUser('sub') userId: string, @Query() query: ListInboxQueryDto) {
    return this.inbox.list(userId, query);
  }

  @Get('counts')
  @ApiOkResponse({ type: InboxCountsDto })
  counts(@CurrentUser('sub') userId: string) {
    return this.inbox.counts(userId);
  }

  @Get('questions')
  @ApiOkResponse({ type: [InboxQuestionGroupDto] })
  questions(@CurrentUser('sub') userId: string) {
    return this.inbox.questions(userId);
  }

  @Post('questions')
  @HttpCode(200)
  @ApiOkResponse({ type: InboxQuestionsAnsweredDto })
  answerQuestions(@CurrentUser('sub') userId: string, @Body() dto: AnswerQuestionsDto) {
    return this.inbox.answerQuestions(userId, dto.answers);
  }

  @Post(':id/answer')
  @HttpCode(200)
  @ApiOkResponse({ type: InboxAnswerResultDto })
  answer(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() dto: AnswerInboxItemDto) {
    return this.inbox.answer(userId, id, dto);
  }

  @Post(':id/dismiss')
  @HttpCode(200)
  @ApiOkResponse({ type: InboxItemRecordDto })
  dismiss(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.inbox.dismiss(userId, id);
  }
}
