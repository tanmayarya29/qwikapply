-- 0005_json_columns: JSON-holding TEXT columns -> jsonb, and low-risk string columns -> enums.
-- Data is preserved. Rows holding invalid JSON are repaired by the temporary helper below
-- (never fails the migration); the helper is dropped at the end.

-- ---------------------------------------------------------------------------------------------
-- Helper: qa_to_jsonb(txt, empty_val, mode)
--   NULL / blank          -> empty_val
--   valid JSON            -> parsed value
--   invalid JSON, 'csv'   -> JSON array of the comma-split, trimmed, non-empty parts (legacy "a, b")
--   invalid JSON, 'wrap'  -> first try un-escaping a double-escaped body (`{\"a\":1}`), else
--                            {"_legacyRaw": <original text>} so no data is lost
-- ---------------------------------------------------------------------------------------------
CREATE FUNCTION qa_to_jsonb(txt text, empty_val jsonb, mode text) RETURNS jsonb AS $$
BEGIN
  IF txt IS NULL OR btrim(txt) = '' THEN
    RETURN empty_val;
  END IF;
  BEGIN
    RETURN txt::jsonb;
  EXCEPTION WHEN others THEN
    NULL;
  END;
  IF mode = 'csv' THEN
    RETURN COALESCE(
      (SELECT jsonb_agg(to_jsonb(btrim(p))) FROM unnest(string_to_array(txt, ',')) AS p WHERE btrim(p) <> ''),
      empty_val
    );
  END IF;
  BEGIN
    RETURN (('"' || txt || '"')::jsonb #>> '{}')::jsonb;
  EXCEPTION WHEN others THEN
    NULL;
  END;
  RETURN jsonb_build_object('_legacyRaw', txt);
END;
$$ LANGUAGE plpgsql IMMUTABLE;

-- ---------------------------------------------------------------------------------------------
-- JSON columns
-- ---------------------------------------------------------------------------------------------
ALTER TABLE "resumes"
  ALTER COLUMN "contentJson" TYPE JSONB USING qa_to_jsonb("contentJson", '{}'::jsonb, 'wrap');

ALTER TABLE "job_preferences"
  ALTER COLUMN "excludeCompanies" DROP DEFAULT,
  ALTER COLUMN "preferredSizes" DROP DEFAULT;
ALTER TABLE "job_preferences"
  ALTER COLUMN "keywords" TYPE JSONB USING qa_to_jsonb("keywords", '[]'::jsonb, 'csv'),
  ALTER COLUMN "synonymMap" TYPE JSONB USING qa_to_jsonb("synonymMap", '{}'::jsonb, 'wrap'),
  ALTER COLUMN "locations" TYPE JSONB USING qa_to_jsonb("locations", '[]'::jsonb, 'csv'),
  ALTER COLUMN "platforms" TYPE JSONB USING qa_to_jsonb("platforms", '[]'::jsonb, 'csv'),
  ALTER COLUMN "excludeCompanies" TYPE JSONB USING qa_to_jsonb("excludeCompanies", '[]'::jsonb, 'csv'),
  ALTER COLUMN "preferredSizes" TYPE JSONB USING qa_to_jsonb("preferredSizes", '[]'::jsonb, 'csv');
ALTER TABLE "job_preferences"
  ALTER COLUMN "excludeCompanies" SET DEFAULT '[]',
  ALTER COLUMN "preferredSizes" SET DEFAULT '[]';

ALTER TABLE "job_listings" ALTER COLUMN "requirements" DROP DEFAULT;
ALTER TABLE "job_listings"
  ALTER COLUMN "requirements" TYPE JSONB USING qa_to_jsonb("requirements", '[]'::jsonb, 'csv');
ALTER TABLE "job_listings" ALTER COLUMN "requirements" SET DEFAULT '[]';

ALTER TABLE "career_monitors" ALTER COLUMN "keywords" DROP DEFAULT;
ALTER TABLE "career_monitors"
  ALTER COLUMN "keywords" TYPE JSONB USING qa_to_jsonb("keywords", '[]'::jsonb, 'csv');
ALTER TABLE "career_monitors" ALTER COLUMN "keywords" SET DEFAULT '[]';

ALTER TABLE "scrape_results" ALTER COLUMN "jobUrls" DROP DEFAULT;
ALTER TABLE "scrape_results"
  ALTER COLUMN "jobUrls" TYPE JSONB USING qa_to_jsonb("jobUrls", '[]'::jsonb, 'csv');
ALTER TABLE "scrape_results" ALTER COLUMN "jobUrls" SET DEFAULT '[]';

ALTER TABLE "job_application_patterns"
  ALTER COLUMN "metadata" TYPE JSONB USING
    CASE WHEN "metadata" IS NULL OR btrim("metadata") = '' THEN NULL ELSE qa_to_jsonb("metadata", '{}'::jsonb, 'wrap') END;

ALTER TABLE "ai_routing_config"
  ALTER COLUMN "config" TYPE JSONB USING qa_to_jsonb("config", '{}'::jsonb, 'wrap');

ALTER TABLE "browser_sessions"
  ALTER COLUMN "fingerprintJson" TYPE JSONB USING qa_to_jsonb("fingerprintJson", '{}'::jsonb, 'wrap');

DROP FUNCTION qa_to_jsonb(text, jsonb, text);

-- ---------------------------------------------------------------------------------------------
-- Enums (values match existing data exactly; the cast fails loudly on any unexpected value)
-- ---------------------------------------------------------------------------------------------
CREATE TYPE "InboxKind" AS ENUM ('question', 'approval', 'login', 'captcha', 'info');
CREATE TYPE "InboxStatus" AS ENUM ('open', 'answered', 'dismissed', 'expired');
CREATE TYPE "AutopilotMode" AS ENUM ('review', 'auto_threshold', 'full_auto');
CREATE TYPE "NotificationDigest" AS ENUM ('instant', 'daily');
CREATE TYPE "SubscriptionPlan" AS ENUM ('free', 'pro', 'team');
CREATE TYPE "SubscriptionStatus" AS ENUM ('active', 'trialing', 'past_due', 'canceled');

ALTER TABLE "inbox_items" ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "inbox_items"
  ALTER COLUMN "kind" TYPE "InboxKind" USING "kind"::"InboxKind",
  ALTER COLUMN "status" TYPE "InboxStatus" USING "status"::"InboxStatus";
ALTER TABLE "inbox_items" ALTER COLUMN "status" SET DEFAULT 'open';

ALTER TABLE "autopilot_settings" ALTER COLUMN "mode" DROP DEFAULT;
ALTER TABLE "autopilot_settings"
  ALTER COLUMN "mode" TYPE "AutopilotMode" USING "mode"::"AutopilotMode";
ALTER TABLE "autopilot_settings" ALTER COLUMN "mode" SET DEFAULT 'review';

ALTER TABLE "notification_settings" ALTER COLUMN "digest" DROP DEFAULT;
ALTER TABLE "notification_settings"
  ALTER COLUMN "digest" TYPE "NotificationDigest" USING "digest"::"NotificationDigest";
ALTER TABLE "notification_settings" ALTER COLUMN "digest" SET DEFAULT 'instant';

ALTER TABLE "subscriptions" ALTER COLUMN "plan" DROP DEFAULT, ALTER COLUMN "status" DROP DEFAULT;
ALTER TABLE "subscriptions"
  ALTER COLUMN "plan" TYPE "SubscriptionPlan" USING "plan"::"SubscriptionPlan",
  ALTER COLUMN "status" TYPE "SubscriptionStatus" USING "status"::"SubscriptionStatus";
ALTER TABLE "subscriptions"
  ALTER COLUMN "plan" SET DEFAULT 'free',
  ALTER COLUMN "status" SET DEFAULT 'active';
