import { IsEmail, IsOptional, IsString, MaxLength, MinLength } from 'class-validator';

export class ConfigureImapDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(1)
  appPassword: string;
}

export class SendCustomEmailDto {
  /** Optional; if provided it must be the user's own linked mailbox. */
  @IsOptional()
  @IsEmail()
  to?: string;

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  message?: string;
}
