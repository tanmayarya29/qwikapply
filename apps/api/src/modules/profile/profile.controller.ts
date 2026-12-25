import { ApiOkResponse } from '@nestjs/swagger';
import { ApplicationProfileDto, ProfileCheckResultDto, SetupResultDto } from './dto/profile-response.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { Body, Controller, Get, HttpCode, Post, Put, UploadedFile, UseInterceptors } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ApplicationProfileService } from './application-profile.service';
import { ProfileCheckDto, SetupDto, UpdateApplicationProfileDto } from './dto/profile.dto';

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

  /** Takes the pasted profile page, or its PDF. Neither is kept. */
  @Post('check')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 5 * 1024 * 1024, files: 1 } }))
  @ApiOkResponse({ type: ProfileCheckResultDto })
  check(@CurrentUser('sub') userId: string, @Body() dto: ProfileCheckDto, @UploadedFile() file?: Express.Multer.File) {
    return this.profile.checkProfile(userId, dto, file?.buffer);
  }
}
