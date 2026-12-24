-- AlterTable
ALTER TABLE "job_preferences"
  ADD COLUMN "experienceLevels" JSONB NOT NULL DEFAULT '[]',
  ADD COLUMN "maxYearsRequired" INTEGER,
  ADD COLUMN "graduationYears" INTEGER[] DEFAULT ARRAY[]::INTEGER[],
  ADD COLUMN "postedWithin" TEXT NOT NULL DEFAULT 'month',
  ADD COLUMN "searchAllCombinations" BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN "sendLevelFilter" BOOLEAN NOT NULL DEFAULT true;

-- AlterTable
ALTER TABLE "autopilot_settings"
  ALTER COLUMN "scanSearches" SET DEFAULT 5,
  ADD COLUMN "scanCursor" INTEGER NOT NULL DEFAULT 0;
