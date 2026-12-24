-- CreateExtension
CREATE EXTENSION IF NOT EXISTS "vector";

-- AlterTable
ALTER TABLE "applications" ADD COLUMN     "matchReason" TEXT;

-- AlterTable
ALTER TABLE "companies" ADD COLUMN     "atsBoardToken" TEXT,
ADD COLUMN     "atsProvider" TEXT;

-- AlterTable
ALTER TABLE "job_listings" ADD COLUMN     "embedding" vector,
ADD COLUMN     "embeddingModel" TEXT,
ADD COLUMN     "externalId" TEXT;

-- AlterTable
ALTER TABLE "resumes" ADD COLUMN     "embedding" vector,
ADD COLUMN     "embeddingModel" TEXT;

-- CreateTable
CREATE TABLE "autopilot_settings" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'review',
    "paused" BOOLEAN NOT NULL DEFAULT false,
    "dryRun" BOOLEAN NOT NULL DEFAULT false,
    "minMatchScore" INTEGER NOT NULL DEFAULT 60,
    "autoApplyThreshold" INTEGER NOT NULL DEFAULT 85,
    "dailyCap" INTEGER NOT NULL DEFAULT 10,
    "perPlatformDailyCap" JSONB NOT NULL DEFAULT '{}',
    "companyCooldownDays" INTEGER NOT NULL DEFAULT 30,
    "activeHoursStart" INTEGER NOT NULL DEFAULT 9,
    "activeHoursEnd" INTEGER NOT NULL DEFAULT 18,
    "activeDays" JSONB NOT NULL DEFAULT '[1,2,3,4,5]',
    "timezone" TEXT NOT NULL DEFAULT 'UTC',
    "includeCompanies" JSONB NOT NULL DEFAULT '[]',
    "excludeCompanies" JSONB NOT NULL DEFAULT '[]',
    "includeKeywords" JSONB NOT NULL DEFAULT '[]',
    "excludeKeywords" JSONB NOT NULL DEFAULT '[]',
    "tailorResume" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "autopilot_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "application_profiles" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "firstName" TEXT,
    "lastName" TEXT,
    "email" TEXT,
    "phone" TEXT,
    "city" TEXT,
    "country" TEXT,
    "linkedinUrl" TEXT,
    "githubUrl" TEXT,
    "portfolioUrl" TEXT,
    "workAuthorization" JSONB NOT NULL DEFAULT '{}',
    "requiresSponsorship" BOOLEAN,
    "willingToRelocate" BOOLEAN,
    "remotePreference" TEXT,
    "salaryExpectation" INTEGER,
    "salaryCurrency" TEXT NOT NULL DEFAULT 'USD',
    "salaryPeriod" TEXT NOT NULL DEFAULT 'year',
    "noticePeriodDays" INTEGER,
    "earliestStartDate" TIMESTAMP(3),
    "yearsExperience" INTEGER,
    "eeoOptIn" BOOLEAN NOT NULL DEFAULT false,
    "eeo" JSONB NOT NULL DEFAULT '{}',
    "extra" JSONB NOT NULL DEFAULT '{}',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "application_profiles_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "inbox_items" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "applicationId" TEXT,
    "kind" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'open',
    "title" TEXT NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "response" JSONB,
    "questionKey" TEXT,
    "priority" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,
    "resolvedAt" TIMESTAMP(3),

    CONSTRAINT "inbox_items_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notification_settings" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "inApp" BOOLEAN NOT NULL DEFAULT true,
    "email" BOOLEAN NOT NULL DEFAULT false,
    "telegram" BOOLEAN NOT NULL DEFAULT false,
    "digest" TEXT NOT NULL DEFAULT 'instant',
    "quietStart" INTEGER,
    "quietEnd" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "notification_settings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "notifications" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "body" TEXT,
    "link" TEXT,
    "readAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "notifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "autopilot_settings_userId_key" ON "autopilot_settings"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "application_profiles_userId_key" ON "application_profiles"("userId");

-- CreateIndex
CREATE INDEX "inbox_items_userId_status_idx" ON "inbox_items"("userId", "status");

-- CreateIndex
CREATE INDEX "inbox_items_applicationId_idx" ON "inbox_items"("applicationId");

-- CreateIndex
CREATE INDEX "inbox_items_userId_questionKey_status_idx" ON "inbox_items"("userId", "questionKey", "status");

-- CreateIndex
CREATE UNIQUE INDEX "notification_settings_userId_key" ON "notification_settings"("userId");

-- CreateIndex
CREATE INDEX "notifications_userId_createdAt_idx" ON "notifications"("userId", "createdAt");

-- CreateIndex
CREATE UNIQUE INDEX "companies_atsProvider_atsBoardToken_key" ON "companies"("atsProvider", "atsBoardToken");

-- AddForeignKey
ALTER TABLE "autopilot_settings" ADD CONSTRAINT "autopilot_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "application_profiles" ADD CONSTRAINT "application_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbox_items" ADD CONSTRAINT "inbox_items_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inbox_items" ADD CONSTRAINT "inbox_items_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notification_settings" ADD CONSTRAINT "notification_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "notifications" ADD CONSTRAINT "notifications_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

