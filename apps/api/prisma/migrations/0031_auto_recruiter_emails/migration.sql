-- Automatic emails to hiring teams. Off until a user turns them on.
ALTER TABLE "recruiter_email_settings" ADD COLUMN "autoSend" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "recruiter_email_settings" ADD COLUMN "realSendingAt" TIMESTAMP(3);
ALTER TABLE "recruiter_emails" ADD COLUMN "auto" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "applications" ADD COLUMN "recruiterEmailSkippedAt" TIMESTAMP(3);
