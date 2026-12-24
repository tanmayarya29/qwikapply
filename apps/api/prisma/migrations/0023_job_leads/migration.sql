-- Jobs found in the user's own job alert emails. Private to the user, and never applied to automatically.
CREATE TABLE "job_leads" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "source" TEXT NOT NULL,
  "title" TEXT NOT NULL,
  "company" TEXT,
  "location" TEXT,
  "url" TEXT NOT NULL,
  "emailedAt" TIMESTAMP(3) NOT NULL,
  "dismissedAt" TIMESTAMP(3),
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  CONSTRAINT "job_leads_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "job_leads_userId_url_key" ON "job_leads"("userId", "url");
CREATE INDEX "job_leads_userId_emailedAt_idx" ON "job_leads"("userId", "emailedAt");
ALTER TABLE "job_leads" ADD CONSTRAINT "job_leads_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
