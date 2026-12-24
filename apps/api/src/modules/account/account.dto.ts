import { Equals, IsString } from 'class-validator';

export class DeleteAccountDto {
  @IsString()
  @Equals('DELETE', { message: 'confirm must be exactly "DELETE"' })
  confirm: string;
}
