import { IsEmail, IsString, MinLength } from 'class-validator';

export class ConfigureImapDto {
  @IsEmail()
  email: string;

  @IsString()
  @MinLength(1)
  appPassword: string;
}
