import { Body, Controller, Get, HttpCode, Post, Put, Req } from '@nestjs/common';
import { ApiOkResponse } from '@nestjs/swagger';
import type { Request } from 'express';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { ConnectionCheckDto } from '../../common/dto/connection-check.dto';
import { OwnAiDto, SaveOwnAiDto, TryModelDto } from './own-ai.dto';
import { OwnAiService } from './own-ai.service';

/** The Models page: which AI does which work on the owner's own computer. */
@Controller('own-ai')
export class OwnAiController {
  constructor(private readonly own: OwnAiService) {}

  @Get()
  @ApiOkResponse({ type: OwnAiDto })
  get(@CurrentUser('sub') userId: string) {
    return this.own.get(userId);
  }

  @Put()
  @ApiOkResponse({ type: OwnAiDto })
  save(@CurrentUser('sub') userId: string, @Body() dto: SaveOwnAiDto, @Req() req: Request) {
    return this.own.save(userId, dto, req.ip);
  }

  /** Asks the model for one word. Nothing about the user is sent, so it works before switching on. */
  @Post('test')
  @HttpCode(200)
  @ApiOkResponse({ type: ConnectionCheckDto })
  test(@CurrentUser('sub') userId: string, @Body() dto: TryModelDto) {
    return this.own.test(userId, dto.provider, dto.model);
  }

  /** Starts scoring a few already scored jobs again with this model. The result is in GET as `comparison`. */
  @Post('compare')
  @HttpCode(200)
  @ApiOkResponse({ type: OwnAiDto })
  compare(@CurrentUser('sub') userId: string, @Body() dto: TryModelDto) {
    return this.own.compare(userId, dto.provider, dto.model);
  }
}
