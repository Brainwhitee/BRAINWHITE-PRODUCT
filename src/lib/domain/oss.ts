// OSS contributor mode foundation (docs/plans/2026-12-02-v2-plan-revised.md section 5). Shared public repos
// belong to one SYSTEM org; each contributor gets a PERSONAL org so User.orgId stays required and every existing
// org-scoped query (graphAccess, retrieve, ...) keeps working unchanged. Public repos are read only through
// canReadPublicRepo, never by widening the org-scoped helpers.
import { Prisma, type OrgKind } from "@prisma/client";
import { randomBytes } from "crypto";
import { z } from "zod";
import { db, type DbClient } from "@/lib/db";
import { isOssModeEnabled } from "@/lib/config";

// Signup and OAuth slugs are slugified to [a-z0-9-] (domain/auth.ts), so a leading "_" can never be taken by a
// team or personal workspace a user names "Brainwhite System".
export const SYSTEM_ORG_SLUG = "_brainwhite-system";
export const SYSTEM_ORG_NAME = "Brainwhite public repositories";
export const PERSONAL_ORG_SLUG_PREFIX = "_personal-";

export type OssOrg = { id: string; slug: string; kind: OrgKind };
const orgSelect = { id: true, slug: true, kind: true } as const;

// Idempotent and safe under concurrency: the upsert runs as INSERT ... ON CONFLICT on the unique slug. A P2002
// from a lost race (possible on clients without native upsert) is answered by reading the winner's row.
export async function getOrCreateSystemOrg(client: DbClient = db): Promise<OssOrg> {
  let org: OssOrg;
  try {
    org = await client.organisation.upsert({
      where: { slug: SYSTEM_ORG_SLUG },
      create: { name: SYSTEM_ORG_NAME, slug: SYSTEM_ORG_SLUG, kind: "SYSTEM" },
      update: {},
      select: orgSelect,
    });
  } catch (e) {
    if (!(e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002")) throw e;
    org = await client.organisation.findUniqueOrThrow({ where: { slug: SYSTEM_ORG_SLUG }, select: orgSelect });
  }
  // Fail closed if the slug ever belongs to a non-SYSTEM org: never treat a customer org as the shared owner.
  if (org.kind !== "SYSTEM") throw new Error(`Organisation ${SYSTEM_ORG_SLUG} exists but is not a SYSTEM org`);
  return org;
}

const personalOrgInput = z.object({ displayName: z.string().trim().min(1, "Display name is required").max(100) });

// Creates the PERSONAL org a contributor's User row will point at. Not wired to signup yet: the caller creates the
// user (role OWNER, orgId = returned id) in the same transaction, as resolveOAuthUser does for team workspaces.
export async function createPersonalOrgForUser(client: DbClient, input: { displayName: string }): Promise<OssOrg> {
  const parsed = personalOrgInput.safeParse(input);
  if (!parsed.success) throw new Error(parsed.error.issues[0].message);
  return client.organisation.create({
    data: {
      name: `${parsed.data.displayName} (personal)`,
      slug: PERSONAL_ORG_SLUG_PREFIX + randomBytes(8).toString("hex"),
      kind: "PERSONAL",
    },
    select: orgSelect,
  });
}

// True only when OSS mode is on, the caller is an active signed-in user, and the repo is PUBLIC_SHARED and owned
// by the SYSTEM org. A team repo is never readable here, whatever its visibility column says.
export async function canReadPublicRepo(
  client: DbClient,
  user: { id: string; status: string } | null,
  repoId: string,
): Promise<boolean> {
  if (!isOssModeEnabled() || !user || user.status !== "ACTIVE") return false;
  const system = await client.organisation.findUnique({ where: { slug: SYSTEM_ORG_SLUG }, select: { id: true, kind: true } });
  if (!system || system.kind !== "SYSTEM") return false;
  const repo = await client.repository.findFirst({
    where: { id: repoId, orgId: system.id, visibility: "PUBLIC_SHARED" },
    select: { id: true },
  });
  return repo !== null;
}
