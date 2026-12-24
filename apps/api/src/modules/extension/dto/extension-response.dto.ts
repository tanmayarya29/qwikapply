export class LinkCodeDto {
  code: string;
  expiresInSeconds: number;
}

export class ExtensionDeviceDto {
  id: string;
  name: string;
  lastSeenAt: Date | null;
  createdAt: Date;
  /** When this browser last reported LinkedIn search results (null = never). */
  lastScanAt: Date | null;
  /** Totals for that scan run. */
  lastScanCounts: ScanCountsDto | null;
}

export class OkDto {
  ok: boolean;
}

export class ScanCountsDto {
  received: number;
  created: number;
  duplicates: number;
  skipped: number;
}

export class ScanSearchDto {
  id: string;
  label: string;
  /** The filtered LinkedIn search page. */
  url: string;
  /** Role + place + Easy Apply + 30 days: opened when the filtered page has no results. */
  relaxedUrl: string;
}

export class ScanPlanDto {
  /** This run's searches (the next window of the role x place combinations). */
  searches: ScanSearchDto[];
  /** All role x place combinations (capped at 200). */
  totalCombinations: number;
  /** Where this run starts in the combination list. */
  cursor: number;
  /** Combinations already searched in this pass before this run. */
  coveredSoFar: number;
  limits: { maxScansPerDay: number; minGapMinutes: number; maxPagesPerSearch: number };
  allowed: boolean;
  /** ok | no_consent | no_searches | paused | outside_hours | min_gap | daily_cap */
  code: string;
  reason: string;
  nextAllowedAt: Date | null;
  scansToday: number;
  lastScanAt: Date | null;
}
