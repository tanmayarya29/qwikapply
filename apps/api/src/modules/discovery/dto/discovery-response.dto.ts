import { ApiProperty } from '@nestjs/swagger';

export class FollowedCompanyCountDto {
  jobListings: number;
}

export class FollowedCompanyDto {
  id: string;
  name: string;
  logoUrl: string | null;
  domain: string | null;
  careerPageUrl: string | null;
  atsProvider: string | null;
  /** Active job listings on the company's board. */
  _count: FollowedCompanyCountDto;
}

export class FollowDto {
  id: string;
  userId: string;
  companyId: string;
  careerUrl: string;
  @ApiProperty({ type: [String] })
  keywords: string[];
  isActive: boolean;
  lastChecked: Date | null;
  createdAt: Date;
  company: FollowedCompanyDto;
}

/** Result of following a company (no nested company object). */
export class FollowResultDto {
  id: string;
  userId: string;
  companyId: string;
  careerUrl: string;
  @ApiProperty({ type: [String] })
  keywords: string[];
  isActive: boolean;
  atsProvider: string | null;
  createdAt: Date;
}

export class UnfollowResultDto {
  deleted: boolean;
}

export class OpenRoleDto {
  id: string;
  title: string;
  location: string | null;
  url: string;
  postedAt: Date | null;
}

export class FollowDetailDto extends FollowDto {
  /** Active roles, newest first (at most 100). */
  roles: OpenRoleDto[];
}

export class CheckNowResultDto {
  /** False when the company's site is not an ATS board we can read automatically. */
  supported: boolean;
  fetched: number;
  upserted: number;
  deactivated: number;
  lastChecked: Date | null;
}
