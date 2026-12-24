import { Transform } from 'class-transformer';
import { IsBoolean, IsIn, IsInt, IsOptional, IsString, Max, MaxLength, Min } from 'class-validator';

export class AdminUsersQueryDto {
  @IsOptional() @IsString() @MaxLength(200) search?: string;
  @IsOptional() @IsInt() @Min(1) page?: number;
  @IsOptional() @IsInt() @Min(1) @Max(100) pageSize?: number;
}

export class AdminUpdateUserDto {
  @IsOptional() @IsIn(['user', 'admin']) role?: 'user' | 'admin';
  /** Raw value kept: implicit conversion would turn the string "false" into true. */
  @IsOptional() @Transform(({ obj }) => obj.suspended) @IsBoolean() suspended?: boolean;
}
