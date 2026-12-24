-- Visa, legal, demographic, signature and terms answers are never stored.
ALTER TABLE "application_profiles"
  DROP COLUMN "workAuthorization",
  DROP COLUMN "requiresSponsorship",
  DROP COLUMN "eeoOptIn",
  DROP COLUMN "eeo";

UPDATE "application_profiles" SET "extra" = "extra" - 'acknowledgePrivacyNotices' WHERE jsonb_typeof("extra") = 'object';

ALTER TABLE "applications" DROP COLUMN "oneTimeAnswers";
