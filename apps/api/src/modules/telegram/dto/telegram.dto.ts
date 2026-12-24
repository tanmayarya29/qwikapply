import { IsString, MaxLength } from 'class-validator';

export class SetTelegramBotDto {
  @IsString()
  @MaxLength(100)
  token: string;
}
