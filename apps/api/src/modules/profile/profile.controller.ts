import { ApiOkResponse } from '@nestjs/swagger';
import { ApplicationProfileDto, LinkedInSuggestionsDto, SetupResultDto } from './dto/profile-response.dto';
import { Body, Controller, Get, HttpCode, Post, Put } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApplicationProfileService } from './application-profile.service';
import { LinkedInTextDto, SetupDto, UpdateApplicationProfileDto } from './dto/profile.dto';

@Controller('profile')
export class ProfileController {
  constructor(private readonly profile: ApplicationProfileService) {}

  @Get()
  @ApiOkResponse({ type: ApplicationProfileDto })
  get(@CurrentUser('sub') userId: string) {
    return this.profile.get(userId);
  }

  @Put()
  @ApiOkResponse({ type: ApplicationProfileDto })
  update(@CurrentUser('sub') userId: string, @Body() dto: UpdateApplicationProfileDto) {
    return this.profile.update(userId, dto);
  }

  @Post('prefill')
  @HttpCode(200)
  @ApiOkResponse({ type: ApplicationProfileDto })
  prefill(@CurrentUser('sub') userId: string) {
    return this.profile.prefillFromResume(userId);
  }

  /** Fills blank settings from the resume, once. */
  @Post('setup')
  @HttpCode(200)
  @ApiOkResponse({ type: SetupResultDto })
  setup(@CurrentUser('sub') userId: string, @Body() dto: SetupDto) {
    return this.profile.setUpFromResume(userId, dto.timezone);
  }

  @Post('linkedin-suggestions')
  @HttpCode(200)
  @ApiOkResponse({ type: LinkedInSuggestionsDto })
  linkedIn(@CurrentUser('sub') userId: string, @Body() dto: LinkedInTextDto) {
    return this.profile.linkedInSuggestions(userId, dto);
  }
}
