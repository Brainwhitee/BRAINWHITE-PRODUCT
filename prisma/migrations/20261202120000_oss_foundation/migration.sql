-- CreateEnum
CREATE TYPE "OrgKind" AS ENUM ('TEAM', 'PERSONAL', 'SYSTEM');

-- CreateEnum
CREATE TYPE "RepoVisibility" AS ENUM ('PRIVATE', 'PUBLIC_SHARED');

-- AlterTable
-- Existing organisations become TEAM through the default (Postgres 11+ adds a constant default without a table rewrite).
ALTER TABLE "Organisation" ADD COLUMN     "kind" "OrgKind" NOT NULL DEFAULT 'TEAM';

-- AlterTable
-- Existing repositories become PRIVATE through the default.
ALTER TABLE "Repository" ADD COLUMN     "visibility" "RepoVisibility" NOT NULL DEFAULT 'PRIVATE',
ADD COLUMN     "githubRepoId" TEXT,
ADD COLUMN     "sizeKb" INTEGER;

-- CreateIndex (hand-written: Prisma cannot model partial unique indexes)
-- At most one shared copy of a public repo+branch. PRIVATE repos are not constrained, so two teams can
-- still import the same repo into their own orgs.
CREATE UNIQUE INDEX "Repository_public_shared_source_location_branch_key" ON "Repository"("source", "location", "branch") WHERE "visibility" = 'PUBLIC_SHARED';
