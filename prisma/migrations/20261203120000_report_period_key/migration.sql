-- AlterTable
ALTER TABLE "Report" ADD COLUMN "periodKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "Report_assignmentId_type_periodKey_key" ON "Report"("assignmentId", "type", "periodKey");
