import { ApiProperty } from '@nestjs/swagger';
import { LEAD_VISA } from '../lead-visa';

export class JobLeadDto {
  id: string;
  @ApiProperty({ enum: ['linkedin', 'indeed'] })
  source: string;
  title: string;
  company: string | null;
  location: string | null;
  url: string;
  emailedAt: Date;
  /** may_sponsor: an official sponsor list names the employer. unknown: abroad, and no list does. Null: we don't know where the job is. */
  @ApiProperty({ enum: LEAD_VISA, nullable: true })
  visa: string | null;
}
