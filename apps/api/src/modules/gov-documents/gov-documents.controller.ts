import { Body, Controller, Delete, Get, Header, HttpCode, Param, Post, Put, Query, StreamableFile, UploadedFile, UseGuards, UseInterceptors } from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiCreatedResponse, ApiNoContentResponse, ApiOkResponse } from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { Public } from '../../common/decorators/public.decorator';
import { ExtensionDeviceGuard } from '../extension/extension-device.guard';
import { GovDetailsDto, GovDocumentDto, GovFormDto, GovFormHelpDto, GovPersonalDto, SaveGovPersonalDto, UploadGovDocumentDto } from './dto/gov-document.dto';
import { GovDocumentsService, MAX_FILE } from './gov-documents.service';

const asDownload = (f: { data: Buffer; mimeType: string; kind: string }) =>
  new StreamableFile(f.data, { type: f.mimeType, disposition: `attachment; filename="${f.kind}.${f.mimeType === 'image/jpeg' ? 'jpg' : 'pdf'}"` });

@Controller('gov-documents')
export class GovDocumentsController {
  constructor(private readonly docs: GovDocumentsService) {}

  @Get()
  @ApiOkResponse({ type: GovDocumentDto, isArray: true })
  list(@CurrentUser('sub') userId: string) {
    return this.docs.list(userId);
  }

  @Post()
  @UseInterceptors(FileInterceptor('file', { limits: { fileSize: MAX_FILE, files: 1 } }))
  @ApiCreatedResponse({ type: GovDocumentDto })
  upload(@CurrentUser('sub') userId: string, @Body() dto: UploadGovDocumentDto, @UploadedFile() file?: Express.Multer.File) {
    return this.docs.upload(userId, dto, file?.buffer);
  }

  @Get('details')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: GovDetailsDto })
  async details(@CurrentUser('sub') userId: string) {
    return { details: await this.docs.details(userId) };
  }

  @Put('details')
  @ApiOkResponse({ type: GovDetailsDto })
  async saveDetails(@CurrentUser('sub') userId: string, @Body() dto: GovDetailsDto) {
    return { details: await this.docs.saveDetails(userId, dto.details) };
  }

  @Get('personal')
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: GovPersonalDto })
  personal(@CurrentUser('sub') userId: string) {
    return this.docs.personalSettings(userId);
  }

  @Put('personal')
  @ApiOkResponse({ type: GovPersonalDto })
  savePersonal(@CurrentUser('sub') userId: string, @Body() dto: SaveGovPersonalDto) {
    return this.docs.savePersonal(userId, dto);
  }

  @Delete('personal')
  @HttpCode(204)
  @ApiNoContentResponse()
  forgetPersonal(@CurrentUser('sub') userId: string) {
    return this.docs.forgetPersonal(userId);
  }

  @Get(':id/file')
  @Header('Cache-Control', 'no-store')
  async file(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return asDownload(await this.docs.read(userId, id));
  }

  @Delete(':id')
  @HttpCode(204)
  @ApiNoContentResponse()
  remove(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.docs.remove(userId, id);
  }
}

/** For the browser extension, on the official form the user has open. */
@Public()
@UseGuards(ExtensionDeviceGuard)
@Controller('extension/gov')
export class GovFormController {
  constructor(private readonly docs: GovDocumentsService) {}

  @Post('form')
  @HttpCode(200)
  @Header('Cache-Control', 'no-store')
  @ApiOkResponse({ type: GovFormHelpDto })
  form(@CurrentUser('sub') userId: string, @Body() dto: GovFormDto) {
    return this.docs.helpWithForm(userId, dto);
  }

  @Get('files/:id')
  @Header('Cache-Control', 'no-store')
  async file(@CurrentUser('sub') userId: string, @Param('id') id: string, @Query('url') url: string) {
    return asDownload(await this.docs.fileForForm(userId, id, url ?? ''));
  }
}
