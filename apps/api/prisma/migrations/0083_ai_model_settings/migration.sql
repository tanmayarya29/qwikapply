-- Which AI connections the owner of this computer switched on, and their order for each kind of work.
CREATE TABLE "ai_model_settings" (
  "userId" TEXT NOT NULL,
  "config" JSONB NOT NULL,
  "updatedAt" TIMESTAMP(3) NOT NULL,
  CONSTRAINT "ai_model_settings_pkey" PRIMARY KEY ("userId")
);
ALTER TABLE "ai_model_settings" ADD CONSTRAINT "ai_model_settings_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
