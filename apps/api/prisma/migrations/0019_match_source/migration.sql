-- How the match score was made: 'ai' | 'similarity' | 'rules'. Only 'ai' scores may lead to an unattended application.
ALTER TABLE "applications"
  ADD COLUMN "matchSource" TEXT NOT NULL DEFAULT 'ai';

UPDATE "applications" SET "matchSource" = 'similarity' WHERE "matchReason" = 'Similarity match (AI review pending)';
