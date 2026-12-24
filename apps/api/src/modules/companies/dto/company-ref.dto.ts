/** Minimal company reference embedded in job, application and inbox responses. */
export class CompanyRefDto {
  id: string;
  name: string;
  logoUrl: string | null;
}
