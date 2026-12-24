import { ApiOkResponse } from '@nestjs/swagger';
import { AdminOverviewDto, AdminUsersPageDto, AdminUpdateUserResultDto } from './dto/admin-response.dto';
import { Body, Controller, Get, Param, Patch, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Roles } from '../../common/decorators/roles.decorator';
import { AdminUpdateUserDto, AdminUsersQueryDto } from './admin.dto';
import { AdminService } from './admin.service';

@Controller('admin')
@Roles('admin')
export class AdminController {
  constructor(private readonly admin: AdminService) {}

  @Get('overview')
  @ApiOkResponse({ type: AdminOverviewDto })
  overview() {
    return this.admin.overview();
  }

  @Get('users')
  @ApiOkResponse({ type: AdminUsersPageDto })
  users(@Query() q: AdminUsersQueryDto) {
    return this.admin.listUsers(q);
  }

  @Patch('users/:id')
  @ApiOkResponse({ type: AdminUpdateUserResultDto })
  updateUser(
    @CurrentUser('sub') adminId: string,
    @Param('id') id: string,
    @Body() dto: AdminUpdateUserDto,
    @Req() req: Request,
  ) {
    return this.admin.updateUser(adminId, id, dto, req.ip);
  }
}
