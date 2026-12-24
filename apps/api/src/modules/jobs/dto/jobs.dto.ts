import { IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class FeedQueryDto {
  @IsOptional()
  @IsIn(['matched', 'skipped'])
  status?: 'matched' | 'skipped';

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  minScore?: number;

  /** Only jobs the company posted in the last day or week. */
  @IsOptional()
  @IsIn(['day', 'week'])
  postedWithin?: 'day' | 'week';

  @IsOptional()
  @IsIn(['best', 'newest'])
  sort?: 'best' | 'newest';

  @IsOptional()
  @IsString()
  @MaxLength(100)
  cursor?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;
}
