import { IsString, Matches, MaxLength, MinLength } from 'class-validator';

export class SetAiKeyDto {
  /** No whitespace: pasted keys often carry a trailing newline, which we trim first. */
  @IsString()
  @MinLength(16)
  @MaxLength(512)
  @Matches(/^\S+$/, { message: 'key must not contain whitespace' })
  key: string;
}
