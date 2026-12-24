-- The user's own answers to work permit, legal and personal questions, encrypted. Every use is off until the user turns it on.
CREATE TABLE "personal_answers" (
  "userId" TEXT NOT NULL,
  "data" TEXT,
  "useEligibility" BOOLEAN NOT NULL DEFAULT false,
  "useLegal" BOOLEAN NOT NULL DEFAULT false,
  "useTraits" BOOLEAN NOT NULL DEFAULT false,
  "privacyNotices" BOOLEAN NOT NULL DEFAULT false,
  "consentAt" TIMESTAMP(3),
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "personal_answers_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "personal_answers" ADD CONSTRAINT "personal_answers_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
