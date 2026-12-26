-- The user's own profile on a job site, read by the extension in their browser. A row exists only while they have that on.
CREATE TABLE "site_profiles" (
  "id" TEXT NOT NULL,
  "userId" TEXT NOT NULL,
  "site" TEXT NOT NULL,
  "text" TEXT,
  "skills" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
  "askedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "readAt" TIMESTAMP(3),
  CONSTRAINT "site_profiles_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "site_profiles_userId_site_key" ON "site_profiles"("userId", "site");
ALTER TABLE "site_profiles" ADD CONSTRAINT "site_profiles_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
