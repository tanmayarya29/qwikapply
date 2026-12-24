import { ApiProperty } from '@nestjs/swagger';
import { CATEGORIES } from '../gov-details';
import { Type } from 'class-transformer';
import { ArrayMaxSize, Equals, IsArray, IsBoolean, IsIn, IsObject, IsOptional, IsString, Length, Matches, MaxLength, ValidateNested } from 'class-validator';

export const DOCUMENT_KINDS = [
  'photo', 'signature', 'thumb', 'declaration', 'id_card', 'class10', 'class12', 'degree', 'marksheet', 'experience', 'name_change',
  'category_certificate', 'disability_certificate',
] as const;
export type DocumentKind = (typeof DOCUMENT_KINDS)[number];

export class UploadGovDocumentDto {
  @ApiProperty({ enum: DOCUMENT_KINDS })
  @IsIn(DOCUMENT_KINDS)
  kind: DocumentKind;

  @IsString()
  @Length(1, 120)
  name: string;

  /** The rule a photo or signature was prepared for: upsc-photo, ibps-signature, custom-photo. */
  @IsOptional()
  @Matches(/^(upsc|ibps|custom)-[a-z]{3,20}$/)
  preset?: string;
}

export class GovDocumentDto {
  id: string;
  @ApiProperty({ enum: DOCUMENT_KINDS })
  kind: string;
  name: string;
  preset: string | null;
  mimeType: string;
  size: number;
  width: number | null;
  height: number | null;
  createdAt: Date;
}

export class GovDetailsDto {
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  @IsObject()
  details: Record<string, string>;
}

export class SaveGovPersonalDto {
  /** The user ticked the box on this very screen. Nothing is saved without it. */
  @Equals(true)
  consent: boolean;

  @IsOptional() @Matches(/^\d{4}-\d{2}-\d{2}$/) birthDate?: string;
  @ApiProperty({ enum: CATEGORIES, required: false })
  @IsOptional() @IsIn(CATEGORIES) category?: (typeof CATEGORIES)[number];
  @IsOptional() @IsBoolean() benchmarkDisability?: boolean;
}

export class GovPersonalDto {
  allowed: boolean;
  birthDate: string | null;
  @ApiProperty({ enum: CATEGORIES, nullable: true })
  category: string | null;
  benchmarkDisability: boolean | null;
}

export class GovFormFieldDto {
  @IsString() @MaxLength(300) key: string;
  @IsString() @MaxLength(1000) label: string;
}

export class GovFormDto {
  @IsString() @MaxLength(2048) url: string;
  @IsArray() @ArrayMaxSize(300) @ValidateNested({ each: true }) @Type(() => GovFormFieldDto) fields: GovFormFieldDto[];
}

export class GovFormAnswerDto {
  key: string;
  value: string | null;
  /** Personal, legal and identity questions: always the user's. */
  userOnly: boolean;
}

export class GovFormFileDto {
  id: string;
  kind: string;
  /** The file name this site asks for. */
  fileName: string;
  mimeType: string;
  /** Prepared for this site's own photo and signature rules. */
  fits: boolean;
}

export class GovFormHelpDto {
  @ApiProperty({ type: [GovFormAnswerDto] })
  answers: GovFormAnswerDto[];
  @ApiProperty({ type: [GovFormFileDto] })
  files: GovFormFileDto[];
}
