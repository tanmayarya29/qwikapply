-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateTable
CREATE TABLE "users" (
    "id" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "phone" TEXT,
    "password" TEXT,
    "avatarUrl" TEXT,
    "role" TEXT NOT NULL DEFAULT 'user',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "telegramChatId" TEXT,

    CONSTRAINT "users_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "gmail_configs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "accessToken" TEXT,
    "refreshToken" TEXT,
    "tokenExpiry" TIMESTAMP(3),
    "status" TEXT NOT NULL DEFAULT 'pending',
    "lastTokenRefresh" TIMESTAMP(3),
    "imapPassword" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "gmail_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "resumes" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "type" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "contentJson" TEXT NOT NULL,
    "rawText" TEXT,
    "fileUrl" TEXT,
    "atsScore" INTEGER,
    "deviationPct" DOUBLE PRECISION,
    "targetJobId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "resumes_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_preferences" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "keywords" TEXT NOT NULL,
    "synonymMap" TEXT NOT NULL,
    "experienceLevel" TEXT NOT NULL,
    "locations" TEXT NOT NULL,
    "remoteOnly" BOOLEAN NOT NULL DEFAULT false,
    "salaryMin" INTEGER,
    "salaryMax" INTEGER,
    "salaryCurrency" TEXT NOT NULL DEFAULT 'USD',
    "platforms" TEXT NOT NULL,
    "excludeCompanies" TEXT NOT NULL DEFAULT '[]',
    "preferredSizes" TEXT NOT NULL DEFAULT '[]',
    "maxAppsPerDay" INTEGER NOT NULL DEFAULT 20,
    "activeHoursStart" INTEGER NOT NULL DEFAULT 9,
    "activeHoursEnd" INTEGER NOT NULL DEFAULT 18,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_preferences_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_listings" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "location" TEXT,
    "description" TEXT NOT NULL,
    "requirements" TEXT NOT NULL DEFAULT '[]',
    "salary" TEXT,
    "jobType" TEXT,
    "postedAt" TIMESTAMP(3),
    "scrapedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "isActive" BOOLEAN NOT NULL DEFAULT true,

    CONSTRAINT "job_listings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "applications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "jobId" TEXT NOT NULL,
    "resumeId" TEXT,
    "platformAccountId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'matched',
    "matchScore" INTEGER,
    "stateMachineState" TEXT NOT NULL DEFAULT 'idle',
    "notes" TEXT,
    "appliedAt" TIMESTAMP(3),
    "lastCheckedAt" TIMESTAMP(3),
    "retryCount" INTEGER NOT NULL DEFAULT 0,
    "nextRetryAt" TIMESTAMP(3),
    "lastError" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "applications_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_timeline" (
    "id" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "details" TEXT,
    "automated" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "application_timeline_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "companies" (
    "id" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "domain" TEXT,
    "logoUrl" TEXT,
    "industry" TEXT,
    "size" TEXT,
    "employeeCount" INTEGER,
    "foundedYear" INTEGER,
    "headquarters" TEXT,
    "description" TEXT,
    "stabilityScore" INTEGER,
    "recentLayoffs" BOOLEAN NOT NULL DEFAULT false,
    "layoffCount" INTEGER,
    "layoffDate" TIMESTAMP(3),
    "hiringTrend" TEXT,
    "fundingStage" TEXT,
    "totalFunding" DOUBLE PRECISION,
    "stockTicker" TEXT,
    "stockPrice" DOUBLE PRECISION,
    "stockChange30d" DOUBLE PRECISION,
    "glassdoorRating" DOUBLE PRECISION,
    "glassdoorUrl" TEXT,
    "careerPageUrl" TEXT,
    "lastScrapedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "companies_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "company_compensation" (
    "id" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "role" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "baseP25" INTEGER,
    "baseP50" INTEGER,
    "baseP75" INTEGER,
    "totalP25" INTEGER,
    "totalP50" INTEGER,
    "totalP75" INTEGER,
    "currency" TEXT NOT NULL DEFAULT 'USD',
    "source" TEXT,
    "scrapedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "company_compensation_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_accounts" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "email" TEXT,
    "password" TEXT,
    "credentialsEncrypted" TEXT,
    "browserProfileId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'active',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "browser_sessions" (
    "id" TEXT NOT NULL,
    "platformAccountId" TEXT NOT NULL,
    "cookiesEncrypted" TEXT NOT NULL,
    "fingerprintJson" TEXT NOT NULL,
    "lastUsed" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "browser_sessions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "qa_bank" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "category" TEXT NOT NULL DEFAULT 'custom',
    "source" TEXT NOT NULL,
    "usageCount" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "qa_bank_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "career_monitors" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "companyId" TEXT NOT NULL,
    "careerUrl" TEXT NOT NULL,
    "keywords" TEXT NOT NULL DEFAULT '[]',
    "frequency" TEXT NOT NULL DEFAULT '12h',
    "autoApply" BOOLEAN NOT NULL DEFAULT false,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "lastChecked" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "career_monitors_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "scrape_results" (
    "id" TEXT NOT NULL,
    "monitorId" TEXT NOT NULL,
    "jobsFound" INTEGER NOT NULL,
    "newJobs" INTEGER NOT NULL,
    "jobUrls" TEXT NOT NULL DEFAULT '[]',
    "scrapedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "scrape_results_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "site_rate_configs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "maxActionsPerHour" INTEGER NOT NULL DEFAULT 10,
    "maxAppsPerDay" INTEGER NOT NULL DEFAULT 15,
    "cooldownMinutes" INTEGER NOT NULL DEFAULT 5,
    "delayMinMs" INTEGER NOT NULL DEFAULT 2000,
    "delayMaxMs" INTEGER NOT NULL DEFAULT 6000,
    "adaptiveMode" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "site_rate_configs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "automation_logs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "agent" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "status" TEXT NOT NULL,
    "details" TEXT,
    "duration" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "automation_logs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_knowledge" (
    "id" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "urlPattern" TEXT NOT NULL,
    "knowledgeType" TEXT NOT NULL,
    "key" TEXT NOT NULL,
    "value" TEXT NOT NULL,
    "successCount" INTEGER NOT NULL DEFAULT 0,
    "failureCount" INTEGER NOT NULL DEFAULT 0,
    "lastUsedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "platform_knowledge_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "discovered_questions" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "questionText" TEXT NOT NULL,
    "fieldType" TEXT NOT NULL,
    "company" TEXT,
    "jobUrl" TEXT,
    "platform" TEXT,
    "frequency" INTEGER NOT NULL DEFAULT 1,
    "lastEncountered" TIMESTAMP(3),
    "answered" BOOLEAN NOT NULL DEFAULT false,
    "suggestedAnswer" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "discovered_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "job_application_patterns" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "url" TEXT NOT NULL,
    "jobTitle" TEXT,
    "company" TEXT,
    "platform" TEXT NOT NULL,
    "isEasyApply" BOOLEAN NOT NULL DEFAULT false,
    "patternType" TEXT NOT NULL,
    "formFieldCount" INTEGER,
    "estimatedTime" INTEGER,
    "applicationsUsed" INTEGER NOT NULL DEFAULT 0,
    "lastApplied" TIMESTAMP(3),
    "metadata" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "job_application_patterns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "llm_usage" (
    "id" TEXT NOT NULL,
    "userId" TEXT,
    "task" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "inputTokens" INTEGER NOT NULL DEFAULT 0,
    "outputTokens" INTEGER NOT NULL DEFAULT 0,
    "latencyMs" INTEGER NOT NULL,
    "success" BOOLEAN NOT NULL,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "llm_usage_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_routing_config" (
    "id" TEXT NOT NULL DEFAULT 'default',
    "config" TEXT NOT NULL,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "updatedBy" TEXT,

    CONSTRAINT "ai_routing_config_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "users_email_key" ON "users"("email");

-- CreateIndex
CREATE UNIQUE INDEX "users_telegramChatId_key" ON "users"("telegramChatId");

-- CreateIndex
CREATE UNIQUE INDEX "gmail_configs_userId_key" ON "gmail_configs"("userId");

-- CreateIndex
CREATE INDEX "resumes_userId_type_idx" ON "resumes"("userId", "type");

-- CreateIndex
CREATE UNIQUE INDEX "job_preferences_userId_key" ON "job_preferences"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "job_listings_url_key" ON "job_listings"("url");

-- CreateIndex
CREATE INDEX "job_listings_companyId_idx" ON "job_listings"("companyId");

-- CreateIndex
CREATE INDEX "job_listings_platform_idx" ON "job_listings"("platform");

-- CreateIndex
CREATE INDEX "applications_userId_status_idx" ON "applications"("userId", "status");

-- CreateIndex
CREATE INDEX "applications_status_idx" ON "applications"("status");

-- CreateIndex
CREATE INDEX "applications_jobId_idx" ON "applications"("jobId");

-- CreateIndex
CREATE UNIQUE INDEX "applications_userId_jobId_key" ON "applications"("userId", "jobId");

-- CreateIndex
CREATE INDEX "application_timeline_applicationId_idx" ON "application_timeline"("applicationId");

-- CreateIndex
CREATE INDEX "application_timeline_applicationId_status_idx" ON "application_timeline"("applicationId", "status");

-- CreateIndex
CREATE UNIQUE INDEX "companies_domain_key" ON "companies"("domain");

-- CreateIndex
CREATE INDEX "companies_name_idx" ON "companies"("name");

-- CreateIndex
CREATE INDEX "company_compensation_companyId_role_idx" ON "company_compensation"("companyId", "role");

-- CreateIndex
CREATE UNIQUE INDEX "platform_accounts_userId_platform_key" ON "platform_accounts"("userId", "platform");

-- CreateIndex
CREATE UNIQUE INDEX "browser_sessions_platformAccountId_key" ON "browser_sessions"("platformAccountId");

-- CreateIndex
CREATE INDEX "qa_bank_userId_idx" ON "qa_bank"("userId");

-- CreateIndex
CREATE INDEX "career_monitors_isActive_idx" ON "career_monitors"("isActive");

-- CreateIndex
CREATE UNIQUE INDEX "career_monitors_userId_companyId_key" ON "career_monitors"("userId", "companyId");

-- CreateIndex
CREATE INDEX "scrape_results_monitorId_idx" ON "scrape_results"("monitorId");

-- CreateIndex
CREATE UNIQUE INDEX "site_rate_configs_userId_siteId_key" ON "site_rate_configs"("userId", "siteId");

-- CreateIndex
CREATE INDEX "automation_logs_userId_createdAt_idx" ON "automation_logs"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "automation_logs_agent_idx" ON "automation_logs"("agent");

-- CreateIndex
CREATE INDEX "platform_knowledge_platform_idx" ON "platform_knowledge"("platform");

-- CreateIndex
CREATE INDEX "platform_knowledge_platform_knowledgeType_idx" ON "platform_knowledge"("platform", "knowledgeType");

-- CreateIndex
CREATE UNIQUE INDEX "platform_knowledge_platform_knowledgeType_key_key" ON "platform_knowledge"("platform", "knowledgeType", "key");

-- CreateIndex
CREATE INDEX "discovered_questions_userId_idx" ON "discovered_questions"("userId");

-- CreateIndex
CREATE INDEX "discovered_questions_frequency_idx" ON "discovered_questions"("frequency");

-- CreateIndex
CREATE INDEX "discovered_questions_answered_idx" ON "discovered_questions"("answered");

-- CreateIndex
CREATE INDEX "discovered_questions_platform_company_idx" ON "discovered_questions"("platform", "company");

-- CreateIndex
CREATE INDEX "job_application_patterns_userId_idx" ON "job_application_patterns"("userId");

-- CreateIndex
CREATE INDEX "job_application_patterns_isEasyApply_idx" ON "job_application_patterns"("isEasyApply");

-- CreateIndex
CREATE INDEX "job_application_patterns_platform_idx" ON "job_application_patterns"("platform");

-- CreateIndex
CREATE UNIQUE INDEX "job_application_patterns_userId_url_key" ON "job_application_patterns"("userId", "url");

-- CreateIndex
CREATE INDEX "llm_usage_userId_createdAt_idx" ON "llm_usage"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "llm_usage_task_idx" ON "llm_usage"("task");

-- AddForeignKey
ALTER TABLE "gmail_configs" ADD CONSTRAINT "gmail_configs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resumes" ADD CONSTRAINT "resumes_targetJobId_fkey" FOREIGN KEY ("targetJobId") REFERENCES "job_listings"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "resumes" ADD CONSTRAINT "resumes_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_preferences" ADD CONSTRAINT "job_preferences_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_listings" ADD CONSTRAINT "job_listings_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_platformAccountId_fkey" FOREIGN KEY ("platformAccountId") REFERENCES "platform_accounts"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_resumeId_fkey" FOREIGN KEY ("resumeId") REFERENCES "resumes"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_jobId_fkey" FOREIGN KEY ("jobId") REFERENCES "job_listings"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "applications" ADD CONSTRAINT "applications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_timeline" ADD CONSTRAINT "application_timeline_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "company_compensation" ADD CONSTRAINT "company_compensation_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_accounts" ADD CONSTRAINT "platform_accounts_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "browser_sessions" ADD CONSTRAINT "browser_sessions_platformAccountId_fkey" FOREIGN KEY ("platformAccountId") REFERENCES "platform_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "qa_bank" ADD CONSTRAINT "qa_bank_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "career_monitors" ADD CONSTRAINT "career_monitors_companyId_fkey" FOREIGN KEY ("companyId") REFERENCES "companies"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "career_monitors" ADD CONSTRAINT "career_monitors_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "scrape_results" ADD CONSTRAINT "scrape_results_monitorId_fkey" FOREIGN KEY ("monitorId") REFERENCES "career_monitors"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "site_rate_configs" ADD CONSTRAINT "site_rate_configs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "automation_logs" ADD CONSTRAINT "automation_logs_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "discovered_questions" ADD CONSTRAINT "discovered_questions_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "job_application_patterns" ADD CONSTRAINT "job_application_patterns_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

