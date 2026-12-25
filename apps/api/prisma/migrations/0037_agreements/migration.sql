ALTER TABLE "personal_answers"
  ADD COLUMN "jobContact" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "noAiInterviews" BOOLEAN NOT NULL DEFAULT false,
  ADD COLUMN "truthful" BOOLEAN NOT NULL DEFAULT false;
