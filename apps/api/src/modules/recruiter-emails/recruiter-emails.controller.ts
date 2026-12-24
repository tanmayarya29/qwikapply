import { Body, Controller, Delete, Get, HttpCode, Param, Patch, Post, Query } from '@nestjs/common';
import { ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  CreateRecruiterEmailDto,
  PublishedAddressDto,
  RecruiterEmailDto,
  RecruiterEmailSettingsDto,
  UpdateRecruiterEmailDto,
  UpdateRecruiterEmailSettingsDto,
} from './dto/recruiter-email.dto';
import { RecruiterEmailsService } from './recruiter-emails.service';

@Controller()
export class RecruiterEmailsController {
  constructor(private readonly emails: RecruiterEmailsService) {}

  @Get('recruiter-emails/settings')
  @ApiOkResponse({ type: RecruiterEmailSettingsDto })
  settings(@CurrentUser('sub') userId: string) {
    return this.emails.settings(userId);
  }

  @Patch('recruiter-emails/settings')
  @ApiOkResponse({ type: RecruiterEmailSettingsDto })
  updateSettings(@CurrentUser('sub') userId: string, @Body() body: UpdateRecruiterEmailSettingsDto) {
    return this.emails.updateSettings(userId, body);
  }

  @Get('recruiter-emails')
  @ApiOkResponse({ type: RecruiterEmailDto, isArray: true })
  list(@CurrentUser('sub') userId: string, @Query('applicationId') applicationId?: string) {
    return this.emails.list(userId, applicationId || undefined);
  }

  /** Hiring addresses the job posting gives out. */
  @Get('applications/:id/recruiter-addresses')
  @ApiOkResponse({ type: PublishedAddressDto, isArray: true })
  addresses(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.emails.addresses(userId, id);
  }

  @Post('applications/:id/recruiter-emails')
  @HttpCode(200)
  @ApiOkResponse({ type: RecruiterEmailDto })
  create(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() body: CreateRecruiterEmailDto) {
    return this.emails.create(userId, id, body.toEmail, body.purpose);
  }

  @Patch('recruiter-emails/:id')
  @ApiOkResponse({ type: RecruiterEmailDto })
  update(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() body: UpdateRecruiterEmailDto) {
    return this.emails.update(userId, id, body);
  }

  /** Sends the first email within minutes, and the follow-ups later if there is no reply. */
  @Post('recruiter-emails/:id/approve')
  @HttpCode(200)
  @ApiOkResponse({ type: RecruiterEmailDto })
  approve(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.emails.approve(userId, id);
  }

  @Post('recruiter-emails/:id/stop')
  @HttpCode(200)
  @ApiOkResponse({ type: RecruiterEmailDto })
  stop(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.emails.stop(userId, id);
  }

  /** Deletes a draft that was never sent. */
  @Delete('recruiter-emails/:id')
  @HttpCode(204)
  @ApiNoContentResponse()
  discard(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.emails.discard(userId, id);
  }
}
