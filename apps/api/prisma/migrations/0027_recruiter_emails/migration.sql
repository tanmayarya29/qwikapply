-- What the user allowed when connecting Gmail with Google sign-in (space separated).
ALTER TABLE "gmail_configs" ADD COLUMN "scopes" TEXT;

-- Emails to recruiters are off until the user turns them on.
CREATE TABLE "recruiter_email_settings" (
  "userId" TEXT NOT NULL,
  "enabled" BOOLEAN NOT NULL DEFAULT false,
  "dailyCap" INTEGER NOT NULL DEFAULT 5,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "recruiter_email_settings_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "recruiter_email_settings" ADD CONSTRAINT "recruiter_email_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "recruiter_emails" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "purpose" TEXT NOT NULL,
  "toEmail" TEXT NOT NULL,
  "addressSource" TEXT NOT NULL,
  "subject" TEXT NOT NULL,
  "body" TEXT NOT NULL,
  "followUps" JSONB NOT NULL DEFAULT '[]',
  "attachResume" BOOLEAN NOT NULL DEFAULT true,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "stopReason" TEXT,
  "error" TEXT,
  "approvedAt" TIMESTAMP(3),
  "sentCount" INTEGER NOT NULL DEFAULT 0,
  "lastSentAt" TIMESTAMP(3),
  "nextSendAt" TIMESTAMP(3),
  "lastCheckedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "recruiter_emails_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "recruiter_emails_applicationId_toEmail_key" ON "recruiter_emails"("applicationId", "toEmail");
CREATE INDEX "recruiter_emails_userId_status_idx" ON "recruiter_emails"("userId", "status");
CREATE INDEX "recruiter_emails_status_nextSendAt_idx" ON "recruiter_emails"("status", "nextSendAt");
ALTER TABLE "recruiter_emails" ADD CONSTRAINT "recruiter_emails_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "recruiter_emails" ADD CONSTRAINT "recruiter_emails_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- One row per message, written before it is sent, so that a crash can never send the same message twice.
CREATE TABLE "recruiter_email_sends" (
  "id" TEXT NOT NULL,
  "recruiterEmailId" TEXT NOT NULL,
  "step" INTEGER NOT NULL,
  "messageId" TEXT NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'sending',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recruiter_email_sends_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "recruiter_email_sends_recruiterEmailId_step_key" ON "recruiter_email_sends"("recruiterEmailId", "step");
ALTER TABLE "recruiter_email_sends" ADD CONSTRAINT "recruiter_email_sends_recruiterEmailId_fkey" FOREIGN KEY ("recruiterEmailId") REFERENCES "recruiter_emails"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Addresses this user must not write to again.
CREATE TABLE "recruiter_email_blocks" (
  "userId" TEXT NOT NULL,
  "email" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "recruiter_email_blocks_pkey" PRIMARY KEY ("userId", "email")
);
ALTER TABLE "recruiter_email_blocks" ADD CONSTRAINT "recruiter_email_blocks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
