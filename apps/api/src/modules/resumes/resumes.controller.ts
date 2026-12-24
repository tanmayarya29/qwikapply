import { ApiCreatedResponse, ApiOkResponse } from '@nestjs/swagger';
import { ResumeDto, ResumeFileLinkDto, SaveStructuredResultDto, StructuredResumeResponseDto } from './dto/resume-response.dto';
import {
  Controller, Post, Get, Put, Delete, Param, Patch, Body,
  UseInterceptors, UploadedFile,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ResumesService } from './resumes.service';
import { MatchingService } from '../matching/matching.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import { CloneResumeDto, StructuredResumeDto, UpdateResumeDto } from './dto/resume.dto';

@Controller('resumes')
export class ResumesController {
  constructor(private readonly resumesService: ResumesService, private readonly matching: MatchingService) {}

  @Post('upload')
  @UseInterceptors(FileInterceptor('file', {
    limits: { fileSize: 10 * 1024 * 1024 }, // 10MB max
    fileFilter: (_req, file, cb) => {
      const allowed = [
        'application/pdf',
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
        'text/plain',
      ];
      cb(null, allowed.includes(file.mimetype));
    },
  }))
  @ApiCreatedResponse({ type: ResumeDto })
  async upload(@CurrentUser('sub') userId: string, @UploadedFile() file: Express.Multer.File) {
    const resume = await this.resumesService.uploadAndParse(userId, file);
    this.matching.matchSoon(userId);
    return resume;
  }

  @Get()
  @ApiOkResponse({ type: ResumeDto, isArray: true })
  async list(@CurrentUser('sub') userId: string) {
    return this.resumesService.findByUser(userId);
  }

  @Get(':id')
  @ApiOkResponse({ type: ResumeDto })
  async findOne(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.resumesService.findById(userId, id);
  }

  @Get(':id/structured')
  @ApiOkResponse({ type: StructuredResumeResponseDto })
  async getStructured(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.resumesService.getStructured(userId, id);
  }

  @Put(':id/structured')
  @ApiOkResponse({ type: SaveStructuredResultDto })
  async saveStructured(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() body: StructuredResumeDto) {
    return this.resumesService.saveStructured(userId, id, body);
  }

  @Get(':id/file')
  @ApiOkResponse({ type: ResumeFileLinkDto })
  async file(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.resumesService.getFileUrl(userId, id);
  }

  @Patch(':id')
  @ApiOkResponse({ type: ResumeDto })
  async update(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() data: UpdateResumeDto) {
    return this.resumesService.update(userId, id, data);
  }

  /** Reads the uploaded file again, keeping the user's own edits. */
  @Post(':id/reread')
  @ApiCreatedResponse({ type: ResumeDto })
  async reread(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.resumesService.reread(userId, id);
  }

  @Post(':id/enrich')
  async enrich(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.resumesService.enrich(userId, id);
  }

  @Post(':id/clone')
  async clone(@CurrentUser('sub') userId: string, @Param('id') id: string, @Body() body: CloneResumeDto) {
    return this.resumesService.cloneResume(userId, id, body?.name);
  }

  @Delete(':id')
  @ApiOkResponse({ type: ResumeDto })
  async delete(@CurrentUser('sub') userId: string, @Param('id') id: string) {
    return this.resumesService.delete(userId, id);
  }
}
