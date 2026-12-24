export class InsightsFunnelDto {
  matched: number;
  applied: number;
  interviewing: number;
  offer: number;
  rejected: number;
  needsYou: number;
}

export class InsightsByResumeDto {
  resumeId: string;
  name: string;
  applied: number;
  responses: number;
  rate: number;
}

export class InsightsByPlatformDto {
  platform: string;
  applied: number;
  responses: number;
  rate: number;
}

export class InsightsWeekDto {
  /** Monday of the week (UTC), YYYY-MM-DD. */
  weekStart: string;
  applied: number;
  responses: number;
}

export class InsightsCompanyDto {
  company: string;
  applied: number;
  responses: number;
}

export class InsightsDto {
  funnel: InsightsFunnelDto;
  /** Responses divided by applications (0..1). */
  responseRate: number;
  medianDaysToResponse: number | null;
  byResume: InsightsByResumeDto[];
  byPlatform: InsightsByPlatformDto[];
  weekly: InsightsWeekDto[];
  topCompanies: InsightsCompanyDto[];
}

export class InterviewQuestionDto {
  question: string;
  why: string;
  answerOutline: string;
}

export class InterviewPrepDto {
  questions: InterviewQuestionDto[];
  topicsToReview: string[];
  companyNotes: string[];
  generatedAt: string;
}

export class FollowUpDraftDto {
  subject: string;
  body: string;
  /** ISO timestamp: a week after applying. */
  sendAfter: string;
}
