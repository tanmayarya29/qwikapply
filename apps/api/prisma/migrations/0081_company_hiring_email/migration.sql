-- An address the company gives on its own site for questions about jobs, and the page it is on.
ALTER TABLE "companies"
  ADD COLUMN "hiringEmail" TEXT,
  ADD COLUMN "hiringEmailUrl" TEXT,
  ADD COLUMN "hiringEmailCheckedAt" TIMESTAMP(3);
