import { IsString, MaxLength, MinLength } from 'class-validator';
import { PublishedAddressDto } from '../../recruiter-emails/dto/recruiter-email.dto';

export const POST_LIMIT = 8000;

export class ReadPostDto {
  /** The post's words, as the user copied them. */
  @IsString() @MinLength(20) @MaxLength(POST_LIMIT)
  text: string;
}

export class SavePostDto extends ReadPostDto {
  /** The post's own link, from "Copy link to post". */
  @IsString() @MaxLength(1000)
  url: string;

  @IsString() @MinLength(2) @MaxLength(150)
  title: string;

  @IsString() @MinLength(1) @MaxLength(100)
  company: string;
}

export class PostReadingDto {
  /** A guess from the post, for the user to check. */
  title: string | null;
  company: string | null;
  /** Hiring addresses the post itself gives. */
  addresses: PublishedAddressDto[];
}

export class SavedPostDto {
  applicationId: string;
  /** False when the user had saved this post before. */
  created: boolean;
  /** 0 to 95, or null when the post gives nothing to compare. */
  score: number | null;
  reason: string | null;
  addresses: PublishedAddressDto[];
}
