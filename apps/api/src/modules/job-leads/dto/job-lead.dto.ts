import { ApiProperty } from '@nestjs/swagger';

export class JobLeadDto {
  id: string;
  @ApiProperty({ enum: ['linkedin', 'indeed'] })
  source: string;
  title: string;
  company: string | null;
  location: string | null;
  url: string;
  emailedAt: Date;
}
