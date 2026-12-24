-- CreateTable
CREATE TABLE "extension_scans" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "searchId" TEXT NOT NULL,
    "received" INTEGER NOT NULL DEFAULT 0,
    "created" INTEGER NOT NULL DEFAULT 0,
    "duplicates" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "extension_scans_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "extension_scans_deviceId_createdAt_idx" ON "extension_scans"("deviceId", "createdAt");

-- CreateIndex
CREATE INDEX "extension_scans_userId_idx" ON "extension_scans"("userId");

-- AddForeignKey
ALTER TABLE "extension_scans" ADD CONSTRAINT "extension_scans_deviceId_fkey" FOREIGN KEY ("deviceId") REFERENCES "extension_devices"("id") ON DELETE CASCADE ON UPDATE CASCADE;
