// ============================================
// QwikApply Shared Types
// ============================================

// ---- Enums ----

export enum ApplicationStatus {
  MATCHED = 'matched',
  RESUME_TAILORED = 'resume_tailored',
  ACCOUNT_CHECKED = 'account_checked',
  APPLYING = 'applying',
  OTP_PENDING = 'otp_pending',
  CAPTCHA_PENDING = 'captcha_pending',
  SUBMITTED = 'submitted',
  SCREENING = 'screening',
  INTERVIEW = 'interview',
  OFFERED = 'offered',
  REJECTED = 'rejected',
  WITHDRAWN = 'withdrawn',
  FAILED = 'failed',
}

export enum Platform {
  LINKEDIN = 'linkedin',
  WORKDAY = 'workday',
  GREENHOUSE = 'greenhouse',
  LEVER = 'lever',
  CUSTOM = 'custom',
}

export enum CompanySize {
  STARTUP = 'startup',        // <50
  SMALL = 'small',            // 50-200
  MID = 'mid',                // 200-1000
  LARGE = 'large',            // 1000-10000
  ENTERPRISE = 'enterprise',  // 10000+
}

export enum CompanyAge {
  NEW = 'new',                // <2 years
  GROWING = 'growing',        // 2-5 years
  ESTABLISHED = 'established', // 5-15 years
  MATURE = 'mature',          // 15+ years
}

export enum HiringTrend {
  GROWING = 'growing',
  STABLE = 'stable',
  SHRINKING = 'shrinking',
}

export enum AgentType {
  SUPERVISOR = 'supervisor',
  JOB_MATCHER = 'job_matcher',
  RESUME_TAILOR = 'resume_tailor',
  PAGE_ANALYZER = 'page_analyzer',
  FORM_FILLER = 'form_filler',
  QA_LEARNER = 'qa_learner',
  SCRAPER = 'scraper',
  STATUS_CHECKER = 'status_checker',
}

export enum HITLTrigger {
  CAPTCHA = 'captcha',
  NEW_QUESTION = 'new_question',
  PHONE_OTP = 'phone_otp',
  EMAIL_OTP = 'email_otp',
  BOT_DETECTED = 'bot_detected',
  ACCOUNT_FLAGGED = 'account_flagged',
  MANUAL_REVIEW = 'manual_review',
}

export enum NotificationChannel {
  EMAIL = 'email',
  WHATSAPP = 'whatsapp',
  DASHBOARD = 'dashboard',
  PUSH = 'push',
}

export enum ResumeType {
  MASTER = 'master',
  TAILORED = 'tailored',
}

export enum GmailConfigType {
  NEW = 'new',
  EXISTING = 'existing',
}

// ---- Interfaces ----

export interface UserProfile {
  id: string;
  email: string;
  name: string;
  phone?: string;
  createdAt: Date;
}

export interface ResumeData {
  personalInfo: {
    name: string;
    email: string;
    phone: string;
    location: string;
    linkedin?: string;
    github?: string;
    portfolio?: string;
  };
  summary: string;
  experience: WorkExperience[];
  education: Education[];
  skills: SkillCategory[];
  certifications?: Certification[];
  projects?: Project[];
}

export interface WorkExperience {
  company: string;
  title: string;
  location: string;
  startDate: string;
  endDate: string | 'Present';
  bullets: string[];
}

export interface Education {
  institution: string;
  degree: string;
  field: string;
  graduationDate: string;
  gpa?: string;
}

export interface SkillCategory {
  category: string;
  skills: string[];
}

export interface Certification {
  name: string;
  issuer: string;
  date: string;
}

export interface Project {
  name: string;
  description: string;
  technologies: string[];
  url?: string;
}

export interface JobPreferences {
  keywords: string[];
  synonymMap: Record<string, string[]>; // "SDE" -> ["SWE", "Software Engineer", "Software Developer"]
  experienceLevel: string;
  locations: string[];
  remoteOnly: boolean;
  salaryRange?: { min: number; max: number; currency: string };
  platforms: Platform[];
  excludeCompanies: string[];
  preferredCompanySizes: CompanySize[];
}

export interface CompanyIntel {
  id: string;
  name: string;
  domain: string;
  logoUrl?: string;
  size: CompanySize;
  employeeCount: number;
  foundedYear: number;
  age: CompanyAge;
  stabilityScore: number;
  recentLayoffs: boolean;
  layoffCount?: number;
  layoffDate?: Date;
  hiringTrend: HiringTrend;
  fundingStage?: string;
  totalFunding?: number;
  stockTicker?: string;
  stockPrice?: number;
  stockChange30d?: number;
  glassdoorRating?: number;
  careerPageUrl?: string;
  compensationData: CompensationEntry[];
  lastScrapedAt: Date;
}

export interface CompensationEntry {
  role: string;
  level: string;
  baseSalary: PercentileRange;
  totalComp: PercentileRange;
}

export interface PercentileRange {
  p25: number;
  p50: number;
  p75: number;
}

export interface SiteRateConfig {
  siteId: string;
  maxActionsPerHour: number;
  maxAppsPerDay: number;
  cooldownMinutes: number;
  delayRange: [number, number]; // [minMs, maxMs]
  adaptiveMode: boolean;
}

export interface JobListing {
  id: string;
  companyId: string;
  companyName: string;
  title: string;
  url: string;
  platform: Platform;
  location: string;
  description: string;
  requirements: string[];
  salary?: string;
  postedAt: Date;
  scrapedAt: Date;
  matchScore?: number;
}

export interface ApplicationRecord {
  id: string;
  userId: string;
  jobId: string;
  resumeId: string;
  status: ApplicationStatus;
  platform: Platform;
  appliedAt?: Date;
  lastCheckedAt?: Date;
  timeline: TimelineEvent[];
  notes?: string;
}

export interface TimelineEvent {
  status: ApplicationStatus;
  timestamp: Date;
  details?: string;
  automated: boolean;
}

export interface QAEntry {
  id: string;
  questionHash: string;
  questionText: string;
  answerText: string;
  source: 'resume' | 'user' | 'learned';
  timesUsed: number;
  lastUsedAt?: Date;
}

export interface DashboardStats {
  totalApplied: number;
  inScreening: number;
  inInterview: number;
  offers: number;
  rejected: number;
  responseRate: number;
  avgResponseDays: number;
  todayApplied: number;
  queuePending: number;
  agentStatus: 'active' | 'paused' | 'error';
}

// ---- API Response Types ----

export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
  message?: string;
}

export interface PaginatedResponse<T> extends ApiResponse<T[]> {
  total: number;
  page: number;
  pageSize: number;
  totalPages: number;
}

// ---- Generated OpenAPI types (npm run gen:types) ----
export type { components as ApiComponents, paths as ApiPaths, operations as ApiOperations } from './api-types';
export * from './eligibility';
