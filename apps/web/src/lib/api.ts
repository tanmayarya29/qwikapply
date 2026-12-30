/**
 * Typed client for the QwikApply API. Everything goes through the same-origin `/backend/*` proxy,
 * which attaches the session token from an httpOnly cookie, so no token lives in the browser.
 * Types are aliases of the generated OpenAPI schemas (`@qwikapply/shared`, regenerate with `npm run gen:types`).
 */
import type { ApiComponents } from '@qwikapply/shared';

// ---------- errors ----------

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    /** Set by the API when the screen has to act on this error. */
    public code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

function readError(res: Response, data: { message?: unknown; error?: unknown } | null): string {
  const m = data?.message ?? data?.error;
  if (Array.isArray(m)) return m.join(' ');
  if (typeof m === 'string' && m) return m;
  if (res.status === 429) return 'Please wait a moment and try again.';
  if (res.status >= 500) return 'Something went wrong on our side. Please try again.';
  return 'Something went wrong. Please try again.';
}

export async function request<T>(path: string, init: RequestInit & { json?: unknown } = {}): Promise<T> {
  const { json, headers, ...rest } = init;
  const res = await fetch(`/backend/${path.replace(/^\//, '')}`, {
    ...rest,
    headers: {
      accept: 'application/json',
      ...(json !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    body: json !== undefined ? JSON.stringify(json) : rest.body,
    credentials: 'same-origin',
  });
  if (res.status === 401 && typeof window !== 'undefined' && !path.startsWith('auth/')) {
    window.location.assign('/login');
    throw new ApiError(401, 'Please sign in again.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => null);
    throw new ApiError(res.status, readError(res, data), typeof data?.code === 'string' ? data.code : undefined);
  }
  if (res.status === 204) return undefined as T;
  const text = await res.text();
  return (text ? JSON.parse(text) : undefined) as T;
}

const qs = (params: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : '';
};

// ---------- types (aliases of the generated OpenAPI schemas; `npm run gen:types`) ----------

type Schemas = ApiComponents['schemas'];

export type ApplyManyResult = Schemas['ApplyManyDto'];
export type User = Schemas['UserDto'];

// admin
export type AdminOverview = Schemas['AdminOverviewDto'];
export type AdminUser = Schemas['AdminUserDto'];
export type AdminUsersPage = Schemas['AdminUsersPageDto'];
export type RouteEntry = Schemas['RouteEntryDto'];
export type AiModel = Schemas['AiModelDto'];
export type AiProviderModels = Schemas['AiProviderModelsDto'];
export type AiRouting = Schemas['AiRoutingDto'];
export type AiTestResult = Schemas['AiTestOkDto'] | Schemas['AiTestFailedDto'];
export type AuditEntry = Schemas['AuditEntryDto'];
export type EasyApplySwitch = Schemas['EasyApplySwitchDto'];
export type SiteAccountsSwitch = Schemas['SiteAccountsSwitchDto'];

// autopilot
export type AutopilotSettings = Schemas['AutopilotSettingsWithLimitsDto'];
/** The per-field {min,max} ranges (the response also carries `workerConcurrency`, a plain number). */
export type AutomationLimits = Omit<Schemas['AutomationLimitsDto'], 'workerConcurrency'>;
export interface AutomationRange { min: number; max: number }
export type AutopilotMode = AutopilotSettings['mode'];
export type AutopilotUpdate = Partial<Omit<AutopilotSettings, 'id' | 'limits' | 'linkedinApplyEnabled'>>;

export type EasyApplyStatus = Schemas['EasyApplyStatusDto'];
export type SiteApplyStatus = Schemas['SiteApplyStatusDto'];
export type ReachStatus = Schemas['ReachStatusDto'];
export type SiteAccountsStatus = Schemas['SiteAccountsStatusDto'];

// profile
export type ApplicationProfile = Schemas['ApplicationProfileDto'];
export type ProfileUpdate = Partial<
  Omit<ApplicationProfile, 'id' | 'earliestStartDate' | 'extra'> & { earliestStartDate: string | null }
>;

// government jobs
export type GovJob = Schemas['GovJobDto'];
export type GovJobs = Schemas['GovJobsDto'];
export type GovLinkCheck = Schemas['LinkCheckDto'];
export type GovDocument = Schemas['GovDocumentDto'];
export type GovPersonal = Schemas['GovPersonalDto'];
export type GovStatus = Schemas['GovStatusDto']['status'];

// resumes
export type Resume = Schemas['ResumeDto'];
export type StructuredResume = Schemas['StructuredResumeDto'];
export type StructuredResumeResponse = Schemas['StructuredResumeResponseDto'];
export type ResumeFileLink = Schemas['ResumeFileLinkDto'];
export type QAEntry = Schemas['QAEntryDto'];
export type ExperienceLevelId = 'internship' | 'entry' | 'associate' | 'mid_senior' | 'director' | 'executive';
export type PostedWithin = 'day' | 'week' | 'month' | 'any';
export type JobPreferences = Schemas['JobPreferencesDto'];
export type SetupResult = Schemas['SetupResultDto'];
export type TelegramStatus = Schemas['TelegramStatusDto'];
export type FollowDetail = Schemas['FollowDetailDto'];
export type OpenRole = Schemas['OpenRoleDto'];
export type CheckNowResult = Schemas['CheckNowResultDto'];

// applications
export type ApplicationScreenshot = Schemas['ApplicationScreenshotDto'];
export type TimelineEntry = Schemas['TimelineEntryDto'];
export type Application = Schemas['ApplicationDto'];
export type TailorResult = Schemas['TailorResultDto'];
export type AppStats = Schemas['ApplicationStatsDto'];
export type InterviewPrep = Schemas['InterviewPrepDto'];
export type FollowUpDraft = Schemas['FollowUpDraftDto'];
export type Insights = Schemas['InsightsDto'];
export type Referrals = Schemas['ReferralsDto'];

// discovery and the job feed
export type Company = Schemas['CompanyRefDto'];
export type Follow = Schemas['FollowDto'];
export type FeedItem = Schemas['FeedItemDto'];

// inbox
export type InboxItem = Schemas['InboxItemDto'];
export type InboxKind = InboxItem['kind'];
export type InboxStatus = InboxItem['status'];
export type AgentStatus = Schemas['AgentStatusDto'];
export type PlatformBreakdown = Schemas['PlatformBreakdownDto'];
export type AgentActivityEntry = Schemas['AgentActivityEntryDto'];
export type AgentProgress = Schemas['AgentProgressResponseDto'];
export type InboxQuestionGroup = Schemas['InboxQuestionGroupDto'];
export type PersonalAnswers = Schemas['PersonalAnswersDto'];
export type InboxQuestion = Schemas['InboxQuestionDto'];
export type PreviewRow = Schemas['InboxPreviewRowDto'];
export type InboxPayload = Schemas['InboxPayloadDto'];
export type InboxCounts = Schemas['InboxCountsDto'];

// outreach
export type Outreach = Schemas['OutreachDto'];
export type PostReading = Schemas['PostReadingDto'];
export type SavedPost = Schemas['SavedPostDto'];
export type OutreachUpdate = { text?: string; status?: Outreach['status'] };
export type RecruiterEmail = Schemas['RecruiterEmailDto'];
export type RecruiterEmailSettings = Schemas['RecruiterEmailSettingsDto'];
export type RecruiterEmailUpdate = Partial<Pick<RecruiterEmail, 'subject' | 'body' | 'followUps' | 'attachResume'>>;
export type PublishedAddress = Schemas['PublishedAddressDto'];
export type JobLead = Schemas['JobLeadDto'];
export type JobSite = Schemas['JobSiteDto'];
export type JobSiteLead = Schemas['JobSiteLeadDto'];
export type ProfileSite = Schemas['ProfileCheckDto']['site'];
export type SiteProfile = Schemas['SiteProfileDto'];
export type ProfileCheckResult = Schemas['ProfileCheckResultDto'];
export type LinkedInDiscover = Schemas['LinkedInDiscoverDto'];
export type JobFreshness = Schemas['JobFreshnessDto'];
export type JobSourceSummary = Schemas['JobSourceSummaryDto'];

// notifications
export type AppNotification = Schemas['AppNotificationDto'];
export type NotificationKind = AppNotification['kind'];
export type NotificationSettings = Schemas['NotificationSettingsDto'];

export type ConnectionCheck = Schemas['ConnectionCheckDto'];
export type KnownPerson = Schemas['KnownPersonDto'];
export type CompanyConnections = Schemas['CompanyConnectionsDto'];
export type GmailStatus = Schemas['GmailStatusDto'];

// Client-only types: the API has no schema for these.
/** Generic cursor page; the API declares one concrete page schema per resource, this is their shared shape. */
export interface Page<T> {
  items: T[];
  nextCursor: string | null;
}
/** Statuses a user may set by hand (a subset of the free-form status string). */
export type ManualStatus = 'submitted' | 'interviewing' | 'offered' | 'rejected' | 'withdrawn';

/** Typed view of Resume.contentJson (the API leaves it a free-form object). */
export interface ParsedResume {
  personalInfo: { name?: string; email?: string; phone?: string; location?: string; linkedin?: string; github?: string; website?: string };
  summary?: string;
  experience?: { role?: string; company?: string }[];
  skills?: string[];
  parseStatus?: string;
}

export function parseResume(r: Resume): ParsedResume {
  try {
    const raw: unknown = r.contentJson;
    const c = (typeof raw === 'string' ? JSON.parse(raw) : raw ?? {}) as Record<string, unknown>;
    return { personalInfo: {}, ...c, parseStatus: c._parseStatus as string | undefined };
  } catch {
    return { personalInfo: {} };
  }
}

// ---------- endpoints ----------

export const api = {
  me: () => request<User>('auth/me'),
  acceptTerms: () => request<unknown>('auth/accept-terms', { method: 'POST', json: {} }),

  password: {
    forgot: (email: string) => request<{ emailAvailable: boolean }>('auth/forgot-password', { method: 'POST', json: { email } }),
    reset: (token: string, password: string) => request<{ ok: boolean }>('auth/reset-password', { method: 'POST', json: { token, password } }),
  },

  /** Which AI does which work, on the owner's own computer. */
  ownAi: {
    get: () => request<OwnAi>('own-ai'),
    save: (data: Schemas['SaveOwnAiDto']) => request<OwnAi>('own-ai', { method: 'PUT', json: data }),
    test: (provider: OwnAiConnection['id'], model: string) => request<ConnectionCheck>('own-ai/test', { method: 'POST', json: { provider, model } }),
    compare: (provider: OwnAiConnection['id'], model: string) => request<OwnAi>('own-ai/compare', { method: 'POST', json: { provider, model } }),
  },

  admin: {
    overview: () => request<AdminOverview>('admin/overview'),
    users: (p: { search?: string; page?: number; pageSize?: number }) => request<AdminUsersPage>(`admin/users${qs(p)}`),
    updateUser: (id: string, data: { role?: 'user' | 'admin'; suspended?: boolean }) =>
      request<unknown>(`admin/users/${id}`, { method: 'PATCH', json: data }),
    models: () => request<AiProviderModels[]>('ai/models'),
    routing: () => request<AiRouting>('ai/routing'),
    saveRouting: (data: AiRouting) => request<AiRouting>('ai/routing', { method: 'PUT', json: data }),
    testModel: (provider: string, model: string) => request<AiTestResult>('ai/test', { method: 'POST', json: { provider, model } }),
    easyApply: () => request<EasyApplySwitch>('admin/easy-apply'),
    siteAccounts: () => request<SiteAccountsSwitch>('admin/site-accounts'),
    /** One site, or every site when no host is given. */
    setSiteAccounts: (v: { enabled: boolean; host?: string }) => request<SiteAccountsSwitch>('admin/site-accounts', { method: 'PUT', json: v }),
    setEasyApply: (enabled: boolean) => request<EasyApplySwitch>('admin/easy-apply', { method: 'PUT', json: { enabled } }),
    audit: (p: { limit?: number; before?: string }) => request<AuditEntry[]>(`audit${qs(p)}`),
  },

  gov: {
    jobs: () => request<GovJobs>('gov-jobs'),
    checkLink: (url: string) => request<GovLinkCheck>('gov-jobs/check-link', { method: 'POST', json: { url } }),
    add: (data: Schemas['AddGovJobDto']) => request<GovJob>('gov-jobs', { method: 'POST', json: data }),
    addNotice: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return request<GovJob[]>('gov-jobs/notice', { method: 'POST', body: form });
    },
    setStatus: (id: string, status: GovStatus) => request<unknown>(`gov-jobs/${id}/status`, { method: 'PUT', json: { status } }),
    documents: () => request<GovDocument[]>('gov-documents'),
    upload: (file: File, kind: GovDocument['kind'], name: string, preset?: string) => {
      const form = new FormData();
      form.append('kind', kind);
      form.append('name', name);
      if (preset) form.append('preset', preset);
      form.append('file', file);
      return request<GovDocument>('gov-documents', { method: 'POST', body: form });
    },
    fileUrl: (id: string) => `/backend/gov-documents/${encodeURIComponent(id)}/file`,
    removeDocument: (id: string) => request<unknown>(`gov-documents/${id}`, { method: 'DELETE' }),
    details: () => request<{ details: Record<string, string> }>('gov-documents/details'),
    saveDetails: (details: Record<string, string>) => request<{ details: Record<string, string> }>('gov-documents/details', { method: 'PUT', json: { details } }),
    /** Birth date, category and disability: kept only while the user has opted in. */
    personal: () => request<GovPersonal>('gov-documents/personal'),
    savePersonal: (data: Schemas['SaveGovPersonalDto']) => request<GovPersonal>('gov-documents/personal', { method: 'PUT', json: data }),
    forgetPersonal: () => request<unknown>('gov-documents/personal', { method: 'DELETE' }),
  },

  resumes: {
    list: () => request<Resume[]>('resumes'),
    upload: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return request<Resume>('resumes/upload', { method: 'POST', body: form });
    },
    /** Reads the uploaded file again; the user's own edits stay. */
    reread: (id: string) => request<Resume>(`resumes/${id}/reread`, { method: 'POST' }),
    remove: (id: string) => request<unknown>(`resumes/${id}`, { method: 'DELETE' }),
    rename: (id: string, name: string) => request<Resume>(`resumes/${id}`, { method: 'PATCH', json: { name } }),
    structured: (id: string) => request<StructuredResumeResponse>(`resumes/${id}/structured`),
    saveStructured: (id: string, data: StructuredResume) =>
      request<{ id: string; structured: StructuredResume; rendered: boolean; renderQueued: boolean }>(`resumes/${id}/structured`, { method: 'PUT', json: data }),
    file: (id: string) => request<ResumeFileLink>(`resumes/${id}/file`),
  },

  profile: {
    get: () => request<ApplicationProfile>('profile'),
    update: (data: ProfileUpdate) => request<ApplicationProfile>('profile', { method: 'PUT', json: data }),
    prefill: () => request<ApplicationProfile>('profile/prefill', { method: 'POST' }),
    /** Compares a pasted profile page, or its PDF, with the resume. With neither, only the drafts come back. */
    check: (site: ProfileSite, mine?: string | File) => {
      const form = new FormData();
      form.append('site', site);
      if (mine instanceof File) form.append('file', mine);
      else if (mine) form.append('text', mine);
      return request<ProfileCheckResult>('profile/check', { method: 'POST', body: form });
    },
    /** The profile the extension reads in the user's own browser. */
    site: (site: ProfileSite) => request<SiteProfile>(`profile/site/${site}`),
    readSite: (site: ProfileSite) => request<SiteProfile>(`profile/site/${site}`, { method: 'POST' }),
    stopSite: (site: ProfileSite) => request<SiteProfile>(`profile/site/${site}`, { method: 'DELETE' }),
    addSkills: (site: ProfileSite, skills: string[]) => request<SiteProfile>(`profile/site/${site}/skills`, { method: 'POST', json: { skills } }),
    /** Fills blank settings from the resume. The server does it once per account. */
    setup: () => request<SetupResult>('profile/setup', { method: 'POST', json: { timezone: Intl.DateTimeFormat().resolvedOptions().timeZone } }),
  },

  preferences: {
    get: () => request<JobPreferences>('users/preferences'),
    /** roles and locations are comma-separated lists; the rest are plain lists. */
    update: (data: {
      roles?: string; locations?: string; remoteOnly?: boolean; experienceLevel?: string; salaryMin?: number;
      workModes?: string[]; employmentTypes?: string[]; includeKeywords?: string[]; excludeKeywords?: string[];
      experienceLevels?: ExperienceLevelId[]; maxYearsRequired?: number | null; graduationYears?: number[];
      postedWithin?: PostedWithin; searchAllCombinations?: boolean; sendLevelFilter?: boolean;
    }) => request<JobPreferences>('users/preferences', { method: 'PATCH', json: data }),
  },

  qa: {
    list: () => request<QAEntry[]>('agents/qa'),
    update: (id: string, data: { answer: string; category?: string }) => request<QAEntry>(`agents/qa/${id}`, { method: 'PATCH', json: data }),
    remove: (id: string) => request<{ deleted: boolean }>(`agents/qa/${id}`, { method: 'DELETE' }),
  },

  telegram: {
    status: () => request<TelegramStatus>('telegram/status'),
    /** Status only; never issues a new link token. */
    poll: () => request<TelegramStatus>('telegram/status?poll=1'),
    check: () => request<ConnectionCheck>('telegram/check', { method: 'POST' }),
    unlink: () => request<{ success: boolean }>('telegram/unlink', { method: 'POST' }),
    setBot: (token: string) => request<Schemas['TelegramBotDto']>('telegram/bot', { method: 'POST', json: { token } }),
  },

  autopilot: {
    get: () => request<AutopilotSettings>('autopilot'),
    aiStatus: () => request<Schemas['AiStatusDto']>('autopilot/ai-status'),
    update: (data: AutopilotUpdate) => request<AutopilotSettings>('autopilot', { method: 'PUT', json: data }),
    pause: () => request<AutopilotSettings>('autopilot/pause', { method: 'POST' }),
    resume: () => request<AutopilotSettings>('autopilot/resume', { method: 'POST' }),
  },

  siteAccounts: {
    get: () => request<SiteAccountsStatus>('site-accounts'),
    set: (v: { signIn?: boolean; create?: boolean }) => request<SiteAccountsStatus>('site-accounts', { method: 'PUT', json: v }),
  },

  linkedin: {
    /** Jobs from the user's alert emails, best first, and a ready-made LinkedIn search. */
    discover: () => request<LinkedInDiscover>('linkedin/discover'),
    readPost: (text: string) => request<PostReading>('linkedin/posts/read', { method: 'POST', json: { text } }),
    savePost: (post: Schemas['SavePostDto']) => request<SavedPost>('linkedin/posts', { method: 'POST', json: post }),
  },

  easyApply: {
    get: () => request<EasyApplyStatus>('easy-apply'),
    /** Turning it on is only offered after the user has accepted the LinkedIn warning. */
    set: (enabled: boolean) => request<EasyApplyStatus>('easy-apply', { method: 'PUT', json: { enabled, acceptRisk: enabled } }),
    /** The extension opens jobs and presses Submit by itself. Offered only after its own warning. */
    setAuto: (enabled: boolean) => request<EasyApplyStatus>('easy-apply/auto', { method: 'PUT', json: { enabled, acceptRisk: enabled } }),
  },

  reach: {
    get: () => request<ReachStatus>('linkedin/reach'),
    /** The extension sends connection requests and referral messages by itself. Offered only after its own warning. */
    set: (enabled: boolean) => request<ReachStatus>('linkedin/reach', { method: 'PUT', json: { enabled, acceptRisk: enabled } }),
  },

  discovery: {
    follow: (data: { careersUrl: string; companyName?: string; keywords?: string[] }) =>
      request<Follow>('discovery/follow', { method: 'POST', json: data }),
    follows: () => request<Follow[]>('discovery/follows'),
    followDetail: (id: string) => request<FollowDetail>(`discovery/follows/${id}`),
    checkNow: (id: string) => request<CheckNowResult>(`discovery/follows/${id}/check`, { method: 'POST' }),
    unfollow: (id: string) => request<{ deleted: boolean }>(`discovery/follows/${id}`, { method: 'DELETE' }),
  },

  matching: {
    run: () => request<{ started: boolean }>('matching/run', { method: 'POST' }),
  },

  jobs: {
    feed: (p: { status?: 'matched' | 'skipped'; minScore?: number; postedWithin?: 'day' | 'week'; visa?: 'stated' | 'likely'; remote?: 'open'; place?: 'home'; platform?: string; sort?: 'home' | 'best' | 'newest'; cursor?: string; limit?: number } = {}) =>
      request<Page<FeedItem>>(`jobs/feed${qs(p)}`),
    sources: () => request<JobSourceSummary[]>('jobs/sources'),
    freshness: () => request<JobFreshness>('jobs/freshness'),
    apply: (applicationId: string, anyway = false) => request<unknown>(`jobs/${applicationId}/apply`, { method: 'POST', json: { anyway } }),
    applyMany: (applicationIds: string[], anyway = false) => request<ApplyManyResult>('jobs/apply', { method: 'POST', json: { applicationIds, anyway } }),
    skip: (applicationId: string) => request<unknown>(`jobs/${applicationId}/skip`, { method: 'POST' }),
  },

  jobLeads: {
    list: () => request<JobLead[]>('job-leads'),
    dismiss: (id: string) => request<void>(`job-leads/${id}/dismiss`, { method: 'POST' }),
  },

  siteApply: {
    get: () => request<SiteApplyStatus[]>('site-apply'),
    /** Turning it on is only offered after the user has accepted that site's warning. */
    set: (site: string, enabled: boolean) => request<SiteApplyStatus[]>(`site-apply/${site}`, { method: 'PUT', json: { enabled, acceptRisk: enabled } }),
  },

  jobSites: {
    get: () => request<Schemas['JobSitesDto']>('job-sites'),
    /** Takes the same role on the company's own board as one of the user's jobs. */
    companyPosting: (leadId: string) => request<Schemas['LeadApplicationDto']>(`job-sites/leads/${leadId}/company-posting`, { method: 'POST' }),
    applied: (leadId: string) => request<Schemas['LeadApplicationDto']>(`job-sites/leads/${leadId}/applied`, { method: 'POST' }),
  },

  outreach: {
    list: (applicationId?: string) => request<Outreach[]>(`outreach${qs({ applicationId })}`),
    create: (applicationId: string, kind: Outreach['kind']) => request<Outreach>(`applications/${applicationId}/outreach`, { method: 'POST', json: { kind } }),
    update: (id: string, data: OutreachUpdate) => request<Outreach>(`outreach/${id}`, { method: 'PATCH', json: data }),
  },

  linkedInConnections: {
    summary: () => request<Schemas['ConnectionsSummaryDto']>('linkedin/connections'),
    companies: () => request<CompanyConnections[]>('linkedin/connections/companies'),
    upload: (file: Blob) => {
      const form = new FormData();
      form.append('file', file, 'Connections.csv');
      return request<Schemas['ConnectionsSummaryDto']>('linkedin/connections', { method: 'POST', body: form });
    },
    remove: () => request<void>('linkedin/connections', { method: 'DELETE' }),
    forApplication: (applicationId: string) => request<KnownPerson[]>(`applications/${applicationId}/connections`),
    setAsked: (applicationId: string, personId: string, asked: boolean) =>
      request<KnownPerson>(`applications/${applicationId}/connections/${personId}/asked`, { method: 'POST', json: { asked } }),
  },

  recruiterEmails: {
    settings: () => request<RecruiterEmailSettings>('recruiter-emails/settings'),
    updateSettings: (data: { enabled?: boolean; dailyCap?: number; autoSend?: boolean }) => request<RecruiterEmailSettings>('recruiter-emails/settings', { method: 'PATCH', json: data }),
    list: (applicationId?: string) => request<RecruiterEmail[]>(`recruiter-emails${qs({ applicationId })}`),
    addresses: (applicationId: string) => request<PublishedAddress[]>(`applications/${applicationId}/recruiter-addresses`),
    create: (applicationId: string, toEmail: string, purpose: RecruiterEmail['purpose']) =>
      request<RecruiterEmail>(`applications/${applicationId}/recruiter-emails`, { method: 'POST', json: { toEmail, purpose } }),
    update: (id: string, data: RecruiterEmailUpdate) => request<RecruiterEmail>(`recruiter-emails/${id}`, { method: 'PATCH', json: data }),
    approve: (id: string) => request<RecruiterEmail>(`recruiter-emails/${id}/approve`, { method: 'POST' }),
    stop: (id: string) => request<RecruiterEmail>(`recruiter-emails/${id}/stop`, { method: 'POST' }),
    discard: (id: string) => request<void>(`recruiter-emails/${id}`, { method: 'DELETE' }),
  },

  applications: {
    list: (status?: string) => request<Application[]>(`applications${qs({ status })}`),
    get: (id: string) => request<Application>(`applications/${id}`),
    screenshots: (id: string) => request<ApplicationScreenshot[]>(`applications/${id}/screenshots`),
    stats: () => request<AppStats>('applications/stats'),
    tailor: (id: string) => request<TailorResult>(`applications/${id}/tailor`, { method: 'POST' }),
    /** archived: true removes (hides) the applications, false restores them (undo). */
    archive: (ids: string[], archived: boolean) =>
      request<{ processed: number; results: { id: string; success: boolean; error?: string }[] }>('applications/archive', { method: 'POST', json: { ids, archived } }),
    setStatus: (id: string, status: ManualStatus) =>
      request<unknown>(`applications/${id}/status`, { method: 'PATCH', json: { status } }),
    interviewPrep: {
      get: (id: string) => request<InterviewPrep>(`applications/${id}/interview-prep`),
      generate: (id: string, refresh = false) =>
        request<InterviewPrep>(`applications/${id}/interview-prep${refresh ? '?refresh=1' : ''}`, { method: 'POST' }),
    },
    followUp: {
      get: (id: string) => request<FollowUpDraft>(`applications/${id}/follow-up`),
      generate: (id: string, refresh = false) =>
        request<FollowUpDraft>(`applications/${id}/follow-up${refresh ? '?refresh=1' : ''}`, { method: 'POST' }),
    },
  },

  insights: () => request<Insights>('insights'),
  referrals: () => request<Referrals>('referrals'),

  inbox: {
    list: (p: { status?: InboxStatus; kind?: InboxKind; cursor?: string; limit?: number } = {}) =>
      request<Page<InboxItem>>(`inbox${qs(p)}`),
    counts: () => request<InboxCounts>('inbox/counts'),
    questions: () => request<InboxQuestionGroup[]>('inbox/questions'),
    answerQuestions: (answers: Record<string, string>) =>
      request<Schemas['InboxQuestionsAnsweredDto']>('inbox/questions', { method: 'POST', json: { answers } }),
    answer: (id: string, body: { answers?: Record<string, string>; approved?: boolean }) =>
      request<{ item: InboxItem; resolvedApplicationIds: string[] }>(`inbox/${id}/answer`, { method: 'POST', json: body }),
    dismiss: (id: string) => request<unknown>(`inbox/${id}/dismiss`, { method: 'POST' }),
  },

  team: {
    list: () => request<AgentStatus[]>('team'),
    setPaused: (key: string, paused: boolean) => request<AgentStatus>(`team/${key}`, { method: 'PUT', json: { paused } }),
    lanes: () => request<{ id: string; name: string; agent: string; mode: string; state: 'active' | 'paused' | 'held' | 'idle'; queued: number; completedToday: number; detail: string }[]>('agents/lanes'),
    activity: (params?: { platform?: string; source?: string; limit?: number }) => {
      const qs = new URLSearchParams();
      if (params?.platform) qs.set('platform', params.platform);
      if (params?.source) qs.set('source', params.source);
      if (params?.limit) qs.set('limit', String(params.limit));
      const q = qs.toString();
      return request<AgentProgress>(`agents/activity${q ? `?${q}` : ''}`);
    },
  },

  personalAnswers: {
    get: () => request<PersonalAnswers>('personal-answers'),
    save: (body: ApiComponents['schemas']['SavePersonalAnswersDto']) =>
      request<Schemas['PersonalAnswersSavedDto']>('personal-answers', { method: 'PUT', json: body }),
    forgetExact: (id: string) => request<unknown>(`personal-answers/exact/${id}`, { method: 'DELETE' }),
    forget: () => request<unknown>('personal-answers', { method: 'DELETE' }),
  },

  notifications: {
    list: (p: { cursor?: string; limit?: number } = {}) => request<Page<AppNotification>>(`notifications${qs(p)}`),
    unreadCount: () => request<{ count: number }>('notifications/unread-count'),
    markRead: (body: ApiComponents['schemas']['MarkReadDto']) =>
      request<{ updated: number }>('notifications/read', { method: 'POST', json: body }),
    settings: () => request<NotificationSettings>('notifications/settings'),
    updateSettings: (data: Partial<NotificationSettings>) =>
      request<NotificationSettings>('notifications/settings', { method: 'PUT', json: data }),
    pushPublicKey: () => request<{ publicKey: string | null }>('notifications/push/public-key'),
    pushSubscribe: (sub: ApiComponents['schemas']['PushSubscribeDto']) =>
      request<{ ok: boolean }>('notifications/push/subscribe', { method: 'POST', json: sub }),
    pushUnsubscribe: (endpoint: string) =>
      request<{ removed: number }>('notifications/push/subscribe', { method: 'DELETE', json: { endpoint } }),
  },

  gmail: {
    status: () => request<GmailStatus>('gmail/status'),
    appPassword: (email: string, appPassword: string) => request<{ configured: boolean }>('gmail/imap', { method: 'POST', json: { email, appPassword } }),
    /** Signs in now; reads and sends nothing. */
    check: () => request<ConnectionCheck>('gmail/check', { method: 'POST' }),
    sendTest: () => request<ConnectionCheck>('gmail/test', { method: 'POST' }),
    disconnect: () => request<{ configured: boolean }>('gmail/disconnect', { method: 'POST' }),
    /** send: also ask Google for permission to send. */
    auth: (send = false) => request<{ url: string }>(`gmail/auth${send ? '?send=true' : ''}`),
  },

  // Optional sections: another service may not be deployed. Callers treat a 404 as "hide this".
  optional: {
    get: <T>(path: string) => request<T>(path),
    send: <T>(path: string, method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', json?: unknown) =>
      request<T>(path, { method, json }),
  },
};

// ---------- optional sections (other services; hidden when the endpoint 404s) ----------

export type BillingOverview = Schemas['BillingOverviewDto'];
export type AiKey = Schemas['AiKeyDto'];
export type OwnAi = Schemas['OwnAiDto'];
export type OwnAiConnection = Schemas['OwnAiConnectionDto'];
export type OwnAiWork = Schemas['OwnAiWorkDto'];
export type ScoreComparison = Schemas['ScoreComparisonDto'];
export type ExtensionDevice = Schemas['ExtensionDeviceDto'];
export const BYOK_PROVIDERS = ['gemini', 'anthropic', 'openai'] as const;
export const optionalApi = {
  billing: {
    get: () => request<BillingOverview>('billing'),
    checkout: (plan: 'pro' | 'team') => request<{ url: string }>('billing/checkout', { method: 'POST', json: { plan } }),
    portal: () => request<{ url: string }>('billing/portal', { method: 'POST' }),
  },
  aiKeys: {
    list: () => request<AiKey[]>('ai-keys'),
    set: (provider: string, key: string) => request<unknown>(`ai-keys/${provider}`, { method: 'PUT', json: { key } }),
    check: (provider: string) => request<ConnectionCheck>(`ai-keys/${provider}/check`, { method: 'POST' }),
    remove: (provider: string) => request<unknown>(`ai-keys/${provider}`, { method: 'DELETE' }),
  },
  extension: {
    linkCode: () => request<{ code: string; expiresInSeconds: number }>('extension/link-code', { method: 'POST' }),
    devices: () => request<ExtensionDevice[]>('extension/devices'),
    revoke: (id: string) => request<unknown>(`extension/devices/${id}`, { method: 'DELETE' }),
  },
  account: {
    delete: () => request<unknown>('account', { method: 'DELETE', json: { confirm: 'DELETE' } }),
  },
};
