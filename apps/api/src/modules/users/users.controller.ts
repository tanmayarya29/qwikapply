import { Controller, Get, Patch, Post, Body } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import { UsersService } from './users.service';
import { MatchingService } from '../matching/matching.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AddPlatformAccountDto, JobPreferencesDto, UpdatePreferencesDto, UpdateProfileDto } from './dto/users.dto';

@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService, private readonly matching: MatchingService) {}

  @Get('profile')
  async getProfile(@CurrentUser('sub') userId: string) {
    return this.usersService.getProfile(userId);
  }

  @Patch('profile')
  async updateProfile(@CurrentUser('sub') userId: string, @Body() body: UpdateProfileDto) {
    return this.usersService.updateProfile(userId, body);
  }

  @Get('dashboard/stats')
  async getDashboardStats(@CurrentUser('sub') userId: string) {
    return this.usersService.getDashboardStats(userId);
  }

  @Get('accounts')
  async getPlatformAccounts(@CurrentUser('sub') userId: string) {
    return this.usersService.getPlatformAccounts(userId);
  }

  @Post('accounts')
  async addPlatformAccount(@CurrentUser('sub') userId: string, @Body() body: AddPlatformAccountDto) {
    return this.usersService.addPlatformAccount(userId, body);
  }

  @Get('preferences')
  @ApiOkResponse({ type: JobPreferencesDto })
  async getPreferences(@CurrentUser('sub') userId: string) {
    return this.usersService.getJobPreferences(userId);
  }

  @Patch('preferences')
  @ApiOkResponse({ type: JobPreferencesDto })
  async updatePreferences(@CurrentUser('sub') userId: string, @Body() body: UpdatePreferencesDto) {
    const saved = await this.usersService.updateJobPreferences(userId, body);
    this.matching.matchSoon(userId);
    return saved;
  }
}
