import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { CompanyRefDto } from '../../companies/dto/company-ref.dto';
import { StructuredResumeDto } from './resume.dto';

export class ResumeTargetJobDto {
  id: string;
  title: string;
  company: CompanyRefDto | null;
}

export class ResumeDto {
  id: string;
  /** master (uploaded) or tailored (generated for one job). */
  type: string;
  name: string;
  /** Parsed resume content; internal keys are prefixed with an underscore (e.g. _parseStatus). */
  @ApiProperty({ type: 'object', additionalProperties: true })
  contentJson: Record<string, unknown>;
  /** Object key of the original upload. */
  fileUrl: string | null;
  /** Object key of the PDF rendered from the structured content. */
  renderedFileKey: string | null;
  renderedAt: Date | null;
  /** How well a tailored version matches its job, 0 to 100. */
  atsScore: number | null;
  /** Only on GET resumes (the job a tailored version was made for). */
  @ApiPropertyOptional({ type: () => ResumeTargetJobDto, nullable: true })
  targetJob?: ResumeTargetJobDto | null;
  createdAt: Date;
  updatedAt: Date;
}

export class StructuredResumeResponseDto {
  id: string;
  name: string;
  type: string;
  renderedAt: Date | null;
  structured: StructuredResumeDto;
}

export class SaveStructuredResultDto {
  id: string;
  structured: StructuredResumeDto;
  rendered: boolean;
  renderQueued: boolean;
}

export class ResumeFileLinkDto {
  /** Short-lived download link. */
  url: string;
  expiresIn: number;
  source: 'rendered' | 'original';
  fileName: string;
}
