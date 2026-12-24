-- What a job post says about visa sponsorship, and where the job may be done from. Filled when a job is next read.
ALTER TABLE "job_listings"
  ADD COLUMN "sponsorship" TEXT,
  ADD COLUMN "sponsorshipQuote" TEXT,
  ADD COLUMN "remote" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "countries" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[];

-- Official lists of employers that may sponsor, or recently applied to sponsor, workers from abroad.
ALTER TABLE "companies"
  ADD COLUMN "sponsorCountries" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  ADD COLUMN "sponsorRecords" JSONB NOT NULL DEFAULT '[]';

ALTER TABLE "job_preferences" ADD COLUMN "abroadIfSponsored" BOOLEAN NOT NULL DEFAULT false;
