import { Controller, Get, HttpCode, Param, Post } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { JobLeadDto } from './dto/job-lead.dto';
import { JobLeadsService } from './job-leads.service';

@Controller('job-leads')
export class JobLeadsController {
  constructor(private readonly leads: JobLeadsService) {}

  /** Jobs from the user's LinkedIn and Indeed alert emails in the last 7 days. */
  @Get()
  @ApiOkResponse({ type: JobLeadDto, isArray: true })
  list(@CurrentUser('sub') userId: string) {
    return this.leads.listForUser(userId);
  }

  @Post(':id/dismiss')
  @HttpCode(204)
  @ApiNoContentResponse()
  dismiss(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.leads.dismiss(userId, id);
  }
}
