-- When the user allowed the extension to send connection requests and referral messages by itself. Null = off.
ALTER TABLE "autopilot_settings" ADD COLUMN "linkedinReachAt" TIMESTAMP(3);

-- Who the extension wrote to on LinkedIn, or that a search for a job found nobody.
CREATE TABLE "linkedin_reach" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "applicationId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "state" TEXT NOT NULL,
  "profileUrl" TEXT,
  "name" TEXT,
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "linkedin_reach_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "linkedin_reach_userId_kind_profileUrl_key" ON "linkedin_reach"("userId", "kind", "profileUrl");
CREATE INDEX "linkedin_reach_userId_createdAt_idx" ON "linkedin_reach"("userId", "createdAt");
CREATE INDEX "linkedin_reach_applicationId_idx" ON "linkedin_reach"("applicationId");
ALTER TABLE "linkedin_reach" ADD CONSTRAINT "linkedin_reach_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "linkedin_reach" ADD CONSTRAINT "linkedin_reach_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
