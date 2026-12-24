import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsObject, IsOptional, IsString, MaxLength, MinLength, ValidateNested } from 'class-validator';

export class UpdateResumeDto {
  @IsOptional()
  @IsObject()
  contentJson?: Record<string, unknown>;

  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;
}

export class CloneResumeDto {
  @IsOptional()
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  name?: string;
}

// ---- Structured resume (editor) ----

const MAX_LIST = 50;

export class ContactDto {
  @IsString() @MaxLength(200) name!: string;
  @IsString() @MaxLength(200) email!: string;
  @IsString() @MaxLength(60) phone!: string;
  @IsString() @MaxLength(200) location!: string;
}

export class ExperienceDto {
  @IsString() @MaxLength(200) company!: string;
  @IsString() @MaxLength(200) title!: string;
  @IsString() @MaxLength(200) location!: string;
  @IsString() @MaxLength(40) start!: string;
  @IsString() @MaxLength(40) end!: string;
  @IsArray() @ArrayMaxSize(30) @IsString({ each: true }) @MaxLength(1000, { each: true }) bullets!: string[];
}

export class EducationDto {
  @IsString() @MaxLength(200) school!: string;
  @IsString() @MaxLength(200) degree!: string;
  @IsString() @MaxLength(200) field!: string;
  @IsString() @MaxLength(40) start!: string;
  @IsString() @MaxLength(40) end!: string;
  @IsString() @MaxLength(20) gpa!: string;
}

export class ProjectDto {
  @IsString() @MaxLength(200) name!: string;
  @IsString() @MaxLength(500) url!: string;
  @IsString() @MaxLength(1000) description!: string;
  @IsArray() @ArrayMaxSize(20) @IsString({ each: true }) @MaxLength(1000, { each: true }) bullets!: string[];
}

export class CertificationDto {
  @IsString() @MaxLength(200) name!: string;
  @IsString() @MaxLength(200) issuer!: string;
  @IsString() @MaxLength(40) date!: string;
}

export class LinkDto {
  @IsString() @MaxLength(100) label!: string;
  @IsString() @MaxLength(500) url!: string;
}

export class StructuredResumeDto {
  @ValidateNested() @Type(() => ContactDto) contact!: ContactDto;

  @IsString() @MaxLength(3000) summary!: string;

  @IsArray() @ArrayMaxSize(MAX_LIST) @ValidateNested({ each: true }) @Type(() => ExperienceDto)
  experience!: ExperienceDto[];

  @IsArray() @ArrayMaxSize(MAX_LIST) @ValidateNested({ each: true }) @Type(() => EducationDto)
  education!: EducationDto[];

  @IsArray() @ArrayMaxSize(200) @IsString({ each: true }) @MaxLength(100, { each: true })
  skills!: string[];

  @IsArray() @ArrayMaxSize(MAX_LIST) @ValidateNested({ each: true }) @Type(() => ProjectDto)
  projects!: ProjectDto[];

  @IsArray() @ArrayMaxSize(MAX_LIST) @ValidateNested({ each: true }) @Type(() => CertificationDto)
  certifications!: CertificationDto[];

  @IsArray() @ArrayMaxSize(20) @ValidateNested({ each: true }) @Type(() => LinkDto)
  links!: LinkDto[];
}
