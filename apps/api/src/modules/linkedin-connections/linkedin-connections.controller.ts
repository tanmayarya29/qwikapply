import { Body, Controller, Delete, Get, HttpCode, Param, Post, UploadedFile, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { AskedDto, CompanyConnectionsDto, ConnectionsSummaryDto, KnownPersonDto } from './dto/linkedin-connections.dto';
import { LinkedInConnectionsService } from './linkedin-connections.service';

@Controller()
export class LinkedInConnectionsController {
  constructor(private readonly connections: LinkedInConnectionsService) {}

  @Get('linkedin/connections')
  @ApiOkResponse({ type: ConnectionsSummaryDto })
  summary(@CurrentUser('sub') userId: string) {
    return this.connections.summary(userId);
  }

  /** LinkedIn's Connections.csv, from the member's own data export. Replaces the last upload. */
  @Post('linkedin/connections')
  @HttpCode(200)
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: 10 * 1024 * 1024, files: 1 } }))
  @ApiOkResponse({ type: ConnectionsSummaryDto })
  upload(@CurrentUser('sub') userId: string, @UploadedFile() file?: Express.Multer.File) {
    return this.connections.upload(userId, file?.buffer);
  }

  @Delete('linkedin/connections')
  @HttpCode(204)
  @ApiNoContentResponse()
  remove(@CurrentUser('sub') userId: string) {
    return this.connections.remove(userId);
  }

  @Get('linkedin/connections/companies')
  @ApiOkResponse({ type: CompanyConnectionsDto, isArray: true })
  companies(@CurrentUser('sub') userId: string) {
    return this.connections.companies(userId);
  }

  @Get('applications/:id/connections')
  @ApiOkResponse({ type: KnownPersonDto, isArray: true })
  forApplication(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.connections.forApplication(userId, id);
  }

  @Post('applications/:id/connections/:connectionId/asked')
  @HttpCode(200)
  @ApiOkResponse({ type: KnownPersonDto })
  setAsked(@CurrentUser('sub') userId: string, @Param('id') id: string, @Param('connectionId') connectionId: string, @Body() body: AskedDto) {
    return this.connections.setAsked(userId, id, connectionId, body.asked);
  }
}
