export class PlanLimitsDto {
  plan: 'free' | 'pro' | 'team';
  maxDailyApplications: number;
  maxFollows: number;
  /** Bring-your-own AI key allowed. */
  byok: boolean;
}

export class BillingUsageDto {
  /** Start of the usage window (UTC day), ISO timestamp. */
  since: string;
  applicationsSubmitted: number;
  llmTokens: number;
  llmInputTokens: number;
  llmOutputTokens: number;
}

export class BillingOverviewDto {
  billingEnabled: boolean;
  plan: 'free' | 'pro' | 'team';
  status: string;
  currentPeriodEnd: Date | null;
  limits: PlanLimitsDto;
  usage: BillingUsageDto;
}

export class UrlResultDto {
  url: string;
}
