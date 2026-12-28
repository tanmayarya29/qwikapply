import { Type } from 'class-transformer';
import {
  ArrayMaxSize, IsArray, IsInt, IsNotEmpty, IsObject, IsOptional, IsString, Max, MaxLength, Min, ValidateNested,
} from 'class-validator';

export class RouteTaskDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  task: string;

  @IsOptional()
  @IsObject()
  context?: Record<string, any>;
}

export class ExpandKeywordsDto {
  @IsArray()
  @ArrayMaxSize(50)
  @IsString({ each: true })
  keywords: string[];

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(60)
  experienceYears?: number;
}

export class TailorResumeDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50000)
  jobDescription: string;

  @IsOptional()
  @IsString()
  @MaxLength(200)
  jobId?: string;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(100)
  maxDeviation?: number;
}

export class AtsScoreDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(100000)
  resumeText: string;

  @IsString()
  @IsNotEmpty()
  @MaxLength(50000)
  jobDescription: string;
}

export class AnswerQuestionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  question: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  fieldType?: string;
}

export class AnswerBatchDto {
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => AnswerQuestionDto)
  questions: AnswerQuestionDto[];
}

export class ClassifyEmailDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(500)
  subject!: string;

  @IsOptional()
  @IsString()
  @MaxLength(5000)
  snippet?: string;
}

export class LearnCorrectionDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(5000)
  question: string;

  @IsString()
  @MaxLength(10000)
  answer: string;

  @IsString()
  @MaxLength(50)
  category: string;
}

export class UpdateQAEntryDto {
  @IsString()
  @MaxLength(10000)
  answer: string;

  @IsOptional()
  @IsString()
  @MaxLength(50)
  category?: string;
}
