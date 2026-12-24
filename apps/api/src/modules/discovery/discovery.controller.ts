import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { CheckNowResultDto, FollowDetailDto, FollowDto, FollowResultDto, UnfollowResultDto } from './dto/discovery-response.dto';
import { Body, Controller, Delete, Get, HttpCode, Param, Post } from '@nestjs/common';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { DiscoveryService } from './discovery.service';
import { FollowCompanyDto } from './dto/discovery.dto';

@Controller('discovery')
export class DiscoveryController {
  constructor(private readonly discovery: DiscoveryService) {}

  @Post('follow')
  @ApiCreatedResponse({ type: FollowResultDto })
  follow(@CurrentUser('sub') userId: string, @Body() dto: FollowCompanyDto) {
    return this.discovery.follow(userId, dto);
  }

  @Get('follows')
  @ApiOkResponse({ type: FollowDto, isArray: true })
  follows(@CurrentUser('sub') userId: string) {
    return this.discovery.listFollows(userId);
  }

  @Get('follows/:id')
  @ApiOkResponse({ type: FollowDetailDto })
  followDetail(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.discovery.followDetail(userId, id);
  }

  @Post('follows/:id/check')
  @HttpCode(200)
  @ApiOkResponse({ type: CheckNowResultDto })
  checkNow(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.discovery.checkNow(userId, id);
  }

  @Delete('follows/:id')
  @ApiOkResponse({ type: UnfollowResultDto })
  unfollow(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.discovery.unfollow(userId, id);
  }

  /** Admin: run the full ATS sync (all followed companies) now. */
  @Roles('admin')
  @Post('sync')
  @HttpCode(202)
  sync() {
    void this.discovery.syncAll().catch(() => undefined);
    return { started: true };
  }
}
