import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { ArrayMaxSize, IsArray, IsBoolean, IsOptional, IsString, MaxLength, ValidateNested } from 'class-validator';

/** What autopilot may use. Each one is the user's own switch. */
export class PersonalUseDto {
  @IsBoolean() eligibility: boolean;
  @IsBoolean() legal: boolean;
  @IsBoolean() traits: boolean;
  /** Agree to employers' privacy notices. Never covers signatures or other terms. */
  @IsBoolean() privacyNotices: boolean;
  /** Tick the box that lets an employer keep the answers to its gender and race survey. */
  @IsBoolean() surveyConsent: boolean;
  /** Agree that an employer may keep the user's details and contact them about jobs, for up to about two years. */
  @IsBoolean() jobContact: boolean;
  /** Promise not to use AI in live interviews. */
  @IsBoolean() noAiInterviews: boolean;
  /** Confirm that the details in the application are true. */
  @IsBoolean() truthful: boolean;
  /** Ask about an employer's terms in the Inbox, and pass on exactly what the user said. Never covers a typed signature. */
  @IsBoolean() askTerms: boolean;
  /** Agree to terms, sign with the user's name and answer open questions without asking first. Includes the smaller ones about terms. */
  @IsBoolean() handsFree: boolean;
}

export class WorkRightDto {
  @IsBoolean() authorized: boolean;
  @IsBoolean() sponsorship: boolean;
}

export class CountryWorkRightDto extends WorkRightDto {
  @IsString() @MaxLength(60) country: string;
}

export class PersonalFactsDto {
  @IsOptional() @IsBoolean() over18?: boolean;
  /** Citizen or resident of, or living in, Cuba, Iran, North Korea, Syria, Russia, Belarus or occupied Ukraine. */
  @IsOptional() @IsBoolean() restrictedCountry?: boolean;
  /** Bound by a non-compete, non-solicitation or other agreement that limits a new job. */
  @IsOptional() @IsBoolean() boundByAgreement?: boolean;
  /** The user or a close relative is or recently was a government official. */
  @IsOptional() @IsBoolean() publicOfficial?: boolean;
  /** Interviews may be recorded or transcribed. */
  @IsOptional() @IsBoolean() recording?: boolean;
}

/** Each value is one of the listed choices, "decline", or for orientation and pronouns the user's own words. */
export class PersonalTraitsDto {
  @IsOptional() @IsString() @MaxLength(60) gender?: string;
  @IsOptional() @IsString() @MaxLength(60) race?: string;
  @IsOptional() @IsString() @MaxLength(60) hispanic?: string;
  @IsOptional() @IsString() @MaxLength(60) veteran?: string;
  @IsOptional() @IsString() @MaxLength(60) disability?: string;
  @IsOptional() @IsString() @MaxLength(60) orientation?: string;
  @IsOptional() @IsString() @MaxLength(60) transgender?: string;
  @IsOptional() @IsString() @MaxLength(60) pronouns?: string;
}

export class SavePersonalAnswersDto {
  @ValidateNested() @Type(() => PersonalUseDto) use: PersonalUseDto;
  @IsArray() @ArrayMaxSize(40) @ValidateNested({ each: true }) @Type(() => CountryWorkRightDto) work: CountryWorkRightDto[];
  @ApiPropertyOptional({ type: WorkRightDto, nullable: true })
  @IsOptional() @ValidateNested() @Type(() => WorkRightDto) elsewhere?: WorkRightDto | null;
  @ValidateNested() @Type(() => PersonalFactsDto) facts: PersonalFactsDto;
  @ValidateNested() @Type(() => PersonalTraitsDto) traits: PersonalTraitsDto;
}

export class ExactAnswerDto {
  id: string;
  question: string;
  @ApiProperty({ type: String, nullable: true })
  country: string | null;
  answer: string;
}

export class PersonalAnswersDto {
  use: PersonalUseDto;
  work: CountryWorkRightDto[];
  @ApiProperty({ type: WorkRightDto, nullable: true })
  elsewhere: WorkRightDto | null;
  facts: PersonalFactsDto;
  traits: PersonalTraitsDto;
  /** Questions answered one by one in the Inbox. */
  exact: ExactAnswerDto[];
  @ApiProperty({ type: Date, nullable: true })
  savedAt: Date | null;
  /** Applications that stopped on these questions and could go on once they are answered. */
  waiting: number;
}

export class PersonalAnswersSavedDto {
  /** Waiting applications sent back to autopilot. */
  resumed: number;
}
