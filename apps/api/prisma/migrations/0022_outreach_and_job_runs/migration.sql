-- One row per scheduled job: when it last ran and how it went.
CREATE TABLE "scheduled_jobs" (
  "name" TEXT NOT NULL,
  "startedAt" TIMESTAMP(3) NOT NULL,
  "finishedAt" TIMESTAMP(3),
  "ok" BOOLEAN,
  "error" TEXT,
  "runs" INTEGER NOT NULL DEFAULT 0,
  CONSTRAINT "scheduled_jobs_pkey" PRIMARY KEY ("name")
);

-- Referral and connection requests the user sends personally.
CREATE TABLE "outreach_messages" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "text" TEXT NOT NULL,
  "status" TEXT NOT NULL DEFAULT 'draft',
  "sentAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "outreach_messages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "outreach_messages_applicationId_kind_key" ON "outreach_messages"("applicationId", "kind");
CREATE INDEX "outreach_messages_userId_status_idx" ON "outreach_messages"("userId", "status");
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "outreach_messages" ADD CONSTRAINT "outreach_messages_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
