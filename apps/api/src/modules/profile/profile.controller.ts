import { ApiOkResponse } from '@nestjs/swagger';
import { ApplicationProfileDto, ProfileCheckResultDto, SetupResultDto, SiteProfileDto } from './dto/profile-response.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApplicationProfileService } from './application-profile.service';
import { SiteProfileService } from './site-profile.service';
import { AddSkillsDto, ProfileCheckDto, SetupDto, SiteParamDto, UpdateApplicationProfileDto } from './dto/profile.dto';

@Controller('profile')
export class ProfileController {
  constructor(
    private readonly profile: ApplicationProfileService,
    private readonly sites: SiteProfileService,
  ) {}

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

  /** Takes the pasted profile page, or its PDF. Neither is kept. */
  @Post('check')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  @ApiOkResponse({ type: ProfileCheckResultDto })
  check(@CurrentUser('sub') userId: string, @Body() dto: ProfileCheckDto, @UploadedFile() file?: Express.Multer.File) {
    return this.profile.checkProfile(userId, dto, file?.buffer);
  }

  /** The profile the extension read in the user's own browser, checked, and what it says that the resume does not. */
  @Get('site/:site')
  @ApiOkResponse({ type: SiteProfileDto })
  site(@CurrentUser('sub') userId: string, @Param() { site }: SiteParamDto) {
    return this.sites.get(userId, site);
  }

  /** Turns that reading on, or asks for it again. */
  @Post('site/:site')
  @HttpCode(200)
  @ApiOkResponse({ type: SiteProfileDto })
  readSite(@CurrentUser('sub') userId: string, @Param() { site }: SiteParamDto) {
    return this.sites.ask(userId, site);
  }

  /** Turns it off and deletes what was read. */
  @Delete('site/:site')
  @ApiOkResponse({ type: SiteProfileDto })
  stopSite(@CurrentUser('sub') userId: string, @Param() { site }: SiteParamDto) {
    return this.sites.stop(userId, site);
  }

  /** Puts the skills the user ticked on their resume. */
  @Post('site/:site/skills')
  @HttpCode(200)
  @ApiOkResponse({ type: SiteProfileDto })
  addSkills(@CurrentUser('sub') userId: string, @Param() { site }: SiteParamDto, @Body() dto: AddSkillsDto) {
    return this.sites.addSkills(userId, site, dto.skills);
  }
}
