-- Complete syncs in a row that no longer listed the job; it closes at the second one.
ALTER TABLE "job_listings" ADD COLUMN "missedSyncs" INTEGER NOT NULL DEFAULT 0;
