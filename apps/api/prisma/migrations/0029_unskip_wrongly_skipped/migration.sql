-- Autopilot used to skip jobs for good in two cases where it should only have waited: the user had just started (often
-- never sent) another application at the same company, or plain rules, not AI, scored the job below the user's minimum.
-- Put those back in the list of matches. Jobs the user skipped or removed are left alone.
UPDATE "applications"
SET "status" = 'matched', "stateMachineState" = 'idle', "lastError" = NULL, "nextRetryAt" = NULL, "updatedAt" = CURRENT_TIMESTAMP
WHERE "status" = 'skipped'
  AND "archivedAt" IS NULL
  AND "submitAttemptedAt" IS NULL
  AND "appliedAt" IS NULL
  AND (
    "lastError" LIKE 'Applied to % recently; cooldown has % day(s) left'
    OR ("matchSource" <> 'ai' AND "lastError" LIKE 'Match score % is below your minimum of %')
  );
