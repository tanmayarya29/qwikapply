import { IsBoolean } from 'class-validator';

export class ConnectionsSummaryDto {
  /** People in the user's last upload. */
  people: number;
  uploadedAt: Date | null;
}

/** How many people the user knows at a company one of their jobs is at. */
export class CompanyConnectionsDto {
  /** The company as the job names it. */
  company: string;
  people: number;
  /** People whose company has a similar name, so it may be another one. */
  possible: number;
}

export class KnownPersonDto {
  id: string;
  name: string;
  position: string | null;
  /** As it was in the user's LinkedIn file. */
  company: string;
  profileUrl: string;
  connectedOn: Date | null;
  /** False when only a similar company name was found. */
  sameCompany: boolean;
  /** A referral request to this person about this job, for the user to send. */
  message: string;
  askedAt: Date | null;
}

export class AskedDto {
  @IsBoolean()
  asked: boolean;
}
