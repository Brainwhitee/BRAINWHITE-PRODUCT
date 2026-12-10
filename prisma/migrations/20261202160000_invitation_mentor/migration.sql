-- AlterTable
ALTER TABLE "Invitation" ADD COLUMN "mentorId" TEXT;

-- CreateIndex
CREATE INDEX "Invitation_mentorId_idx" ON "Invitation"("mentorId");

-- AddForeignKey
ALTER TABLE "Invitation" ADD CONSTRAINT "Invitation_mentorId_fkey" FOREIGN KEY ("mentorId") REFERENCES "User"("id") ON DELETE SET NULL ON UPDATE CASCADE;
