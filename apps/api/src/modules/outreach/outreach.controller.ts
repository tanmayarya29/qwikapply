import { Body, Controller, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CreateOutreachDto, OutreachDto, UpdateOutreachDto } from './dto/outreach.dto';
import { OutreachService } from './outreach.service';

@Controller()
export class OutreachController {
  constructor(private readonly outreach: OutreachService) {}

  /** Referral and connection requests to send, newest first. */
  @Get('outreach')
  @ApiOkResponse({ type: OutreachDto, isArray: true })
  list(@CurrentUser('sub') userId: string, @Query('applicationId') applicationId?: string) {
    return this.outreach.list(userId, applicationId || undefined);
  }

  @Post('applications/:id/outreach')
  @HttpCode(200)
  @ApiOkResponse({ type: OutreachDto })
  create(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() body: CreateOutreachDto) {
    return this.outreach.create(userId, id, body.kind);
  }

  @Patch('outreach/:id')
  @ApiOkResponse({ type: OutreachDto })
  update(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() body: UpdateOutreachDto) {
    return this.outreach.update(userId, id, body);
  }
}
