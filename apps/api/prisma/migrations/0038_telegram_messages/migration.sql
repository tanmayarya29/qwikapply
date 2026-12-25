CREATE TABLE "telegram_messages" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "kind" TEXT NOT NULL,
  "ref" TEXT NOT NULL,
  "messageId" INTEGER NOT NULL,
  "state" TEXT NOT NULL DEFAULT 'waiting',
  "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "telegram_messages_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "telegram_messages_userId_kind_ref_key" ON "telegram_messages"("userId", "kind", "ref");
CREATE INDEX "telegram_messages_userId_state_idx" ON "telegram_messages"("userId", "state");
ALTER TABLE "telegram_messages" ADD CONSTRAINT "telegram_messages_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Connecting Telegram never turned its messages on. Whoever connected it wanted them. Rows changed by hand stay as they are.
INSERT INTO "notification_settings" ("id", "userId", "telegram", "updatedAt")
SELECT gen_random_uuid()::text, u."id", true, CURRENT_TIMESTAMP FROM "users" u
WHERE u."telegramChatId" IS NOT NULL
ON CONFLICT ("userId") DO UPDATE SET "telegram" = true
WHERE "notification_settings"."updatedAt" - "notification_settings"."createdAt" < INTERVAL '1 second';
