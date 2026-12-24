import { Body, Controller, Delete, Get, Header, HttpCode, Query, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AccountService } from './account.service';
import { DeleteAccountDto } from './account.dto';

@Controller('account')
export class AccountController {
  constructor(private readonly account: AccountService) {}

  @Get('export')
  @Header('Content-Disposition', 'attachment; filename="qwikapply-export.json"')
  export(@CurrentUser('sub') userId: string, @Req() req: Request) {
    return this.account.export(userId, req.ip);
  }

  @Delete()
  @HttpCode(200)
  delete(@CurrentUser('sub') userId: string, @Body() dto: DeleteAccountDto, @Req() req: Request) {
    return this.account.delete(userId, dto.confirm, req.ip);
  }

  /** The caller's own security events (logins, key changes, exports). */
  @Get('audit')
  audit(@CurrentUser('sub') userId: string, @Query('limit') limit?: string) {
    return this.account.ownAudit(userId, limit ? Number(limit) : undefined);
  }
}
