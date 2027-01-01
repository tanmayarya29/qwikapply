-- What the extension did the last time it worked on LinkedIn by itself: when, how it ended, and each job with why.
ALTER TABLE "autopilot_settings" ADD COLUMN "linkedinLastRun" JSONB;
