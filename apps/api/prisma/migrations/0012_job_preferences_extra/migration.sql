ALTER TABLE "job_preferences"
  ADD COLUMN "workModes" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "employmentTypes" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "includeKeywords" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "excludeKeywords" JSONB NOT NULL DEFAULT '[]';
