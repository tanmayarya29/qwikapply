export class LinkCodeDto {
  code: string;
  expiresInSeconds: number;
}

export class ExtensionDeviceDto {
  id: string;
  name: string;
  lastSeenAt: Date | null;
  createdAt: Date;
  /** connected | signed_in | signed_out, or null while LinkedIn is not connected in this browser. */
  linkedinState: string | null;
  linkedinCheckedAt: Date | null;
}

export class SavedAnswersDto {
  saved!: number;
}

export class OkDto {
  ok: boolean;
}

/** The user's own rules, checked in the browser against the job page they have open. */
export class EasyApplyRulesDto {
  excludeKeywords: string[];
  includeKeywords: string[];
  maxYearsRequired: number | null;
  graduationYears: number[];
}

export class EasyApplyStatusDto {
  /** false when an admin has stopped Easy Apply for everyone. */
  available: boolean;
  enabled: boolean;
  allowed: boolean;
  /** ok | stopped_for_everyone | off | held | daily_limit | too_soon */
  code: string;
  /** Plain words for the user; empty when allowed. */
  reason: string;
  nextAllowedAt: Date | null;
  startedToday: number;
  dailyLimit: number;
  /** null: the user turned "only jobs that fit" off. */
  rules: EasyApplyRulesDto | null;
}

export class EasyApplyStartedDto {
  applicationId: string;
}

export class EasyApplySwitchDto {
  enabled: boolean;
  updatedAt: Date | null;
}

export class PageStartedDto {
  applicationId: string;
  /** Whether the extension may press the site's Submit button when the user asks for it. */
  maySubmit: boolean;
  /** Plain words on why it only fills here; null when it may submit. */
  fillOnlyReason: string | null;
}
