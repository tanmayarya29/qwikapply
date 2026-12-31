import { ArrayMaxSize, ArrayNotEmpty, IsArray, IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class ApplyBodyDto {
  /** The user was told which rule this job breaks and wants to apply all the same. */
  @IsOptional()
  @IsBoolean()
  anyway?: boolean;
}

export class ApplyManyBodyDto extends ApplyBodyDto {
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  applicationIds: string[];
}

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

  /**
   * Jobs abroad with a visa. stated: the post says the employer sponsors. likely: also relocation help, or an employer
   * on an official sponsor list for that country, unless the post rules it out.
   */
  @IsOptional()
  @IsIn(['stated', 'likely'])
  visa?: 'stated' | 'likely';

  /** Remote jobs that say they take people from the user's own country, or from anywhere. */
  @IsOptional()
  @IsIn(['open'])
  remote?: 'open';

  /** Only jobs in the user's own country, remote ones for people there included. */
  @IsOptional()
  @IsIn(['home'])
  place?: 'home';

  /** home (the default): the user's own country, then remote from anywhere, then abroad with a visa; best score first in each. */
  @IsOptional()
  @IsIn(['home', 'best', 'newest'])
  sort?: 'home' | 'best' | 'newest';

  /** Filter by source/platform (e.g. linkedin, greenhouse, remotive, arbeitnow). */
  @IsOptional()
  @IsString()
  @MaxLength(40)
  platform?: string;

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
