-- AlterTable
ALTER TABLE "applications" ADD COLUMN     "archivedAt" TIMESTAMP(3);

-- CreateIndex
CREATE INDEX "applications_userId_archivedAt_idx" ON "applications"("userId", "archivedAt");
