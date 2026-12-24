import { ArrayMaxSize, ArrayMinSize, IsBoolean, IsArray, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class UpdateApplicationStatusDto {
  @IsString()
  @IsNotEmpty()
  @MaxLength(50)
  status: string;
}

export class BulkDeleteApplicationsDto {
  @IsArray()
  @ArrayMaxSize(500)
  @IsString({ each: true })
  ids: string[];
}

export class ArchiveApplicationsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(500)
  @IsString({ each: true })
  ids: string[];

  /** true removes (hides) them, false restores them (undo). */
  @IsBoolean()
  archived: boolean;
}
