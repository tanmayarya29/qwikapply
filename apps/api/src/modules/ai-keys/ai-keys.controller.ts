import { ApiOkResponse } from '@nestjs/swagger';
import { ConnectionCheckDto } from '../../common/dto/connection-check.dto';
import { AiKeyDeletedDto, AiKeyDto } from './dto/ai-key-response.dto';
import { Body, Controller, Delete, Get, HttpCode, Param, Post, Put, Req } from '@nestjs/common';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AiKeysService } from './ai-keys.service';
import { SetAiKeyDto } from './ai-keys.dto';

@Controller('ai-keys')
export class AiKeysController {
  constructor(private readonly keys: AiKeysService) {}

  /** provider, hint (last 4), createdAt. Never the key. */
  @Get()
  @ApiOkResponse({ type: AiKeyDto, isArray: true })
  list(@CurrentUser('sub') userId: string) {
    return this.keys.list(userId);
  }

  @Put(':provider')
  @ApiOkResponse({ type: AiKeyDto })
  set(
    @CurrentUser('sub') userId: string,
    @Param('provider') provider: string,
    @Body() dto: SetAiKeyDto,
    @Req() req: Request,
  ) {
    return this.keys.set(userId, provider, dto.key, req.ip);
  }

  @Post(':provider/check')
  @HttpCode(200)
  @ApiOkResponse({ type: ConnectionCheckDto })
  check(@CurrentUser('sub') userId: string, @Param('provider') provider: string) {
    return this.keys.check(userId, provider);
  }

  @Delete(':provider')
  @ApiOkResponse({ type: AiKeyDeletedDto })
  remove(@CurrentUser('sub') userId: string, @Param('provider') provider: string, @Req() req: Request) {
    return this.keys.remove(userId, provider, req.ip);
  }
}
