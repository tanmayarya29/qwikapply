-- People from the user's own LinkedIn data export, and who the user asked about which job.
CREATE TABLE "linkedin_connections" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "profileUrl" TEXT NOT NULL,
    "company" TEXT,
    "position" TEXT,
    "connectedOn" TIMESTAMP(3),
    "companyKey" TEXT,
    "companyCore" TEXT,
    "importedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "linkedin_connections_pkey" PRIMARY KEY ("id")
);
CREATE UNIQUE INDEX "linkedin_connections_userId_profileUrl_key" ON "linkedin_connections"("userId", "profileUrl");
CREATE INDEX "linkedin_connections_userId_companyCore_idx" ON "linkedin_connections"("userId", "companyCore");
ALTER TABLE "linkedin_connections" ADD CONSTRAINT "linkedin_connections_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

CREATE TABLE "connection_asks" (
    "userId" TEXT NOT NULL,
    "applicationId" TEXT NOT NULL,
    "profileUrl" TEXT NOT NULL,
    "askedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "connection_asks_pkey" PRIMARY KEY ("applicationId", "profileUrl")
);
CREATE INDEX "connection_asks_userId_idx" ON "connection_asks"("userId");
ALTER TABLE "connection_asks" ADD CONSTRAINT "connection_asks_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "connection_asks" ADD CONSTRAINT "connection_asks_applicationId_fkey" FOREIGN KEY ("applicationId") REFERENCES "applications"("id") ON DELETE CASCADE ON UPDATE CASCADE;
