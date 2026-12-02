import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomBytes } from "crypto";
import type { OrgKind, RepoVisibility } from "@prisma/client";
import { runInTransaction, testDb, type TestTransactionClient } from "tests/setup";
import { canReadPublicRepo, createPersonalOrgForUser, getOrCreateSystemOrg, SYSTEM_ORG_SLUG } from "@/lib/domain/oss";
import { graphAccess } from "@/lib/domain/graph-access";
import { retrieve } from "@/lib/domain/retrieve";
import { isOssModeEnabled } from "@/lib/config";

type Client = TestTransactionClient | typeof testDb;
const tag = () => randomBytes(5).toString("hex");

async function mkOrg(c: Client, kind: OrgKind) {
  const t = tag();
  return c.organisation.create({ data: { name: `oss ${t}`, slug: `oss-test-${t}`, kind } });
}
async function mkUser(c: Client, orgId: string, role = "OWNER", status = "ACTIVE") {
  return c.user.create({ data: { orgId, name: role, email: `oss-${tag()}@example.com`, role, status } });
}
async function mkRepo(c: Client, orgId: string, visibility: RepoVisibility, location = `acme/${tag()}`) {
  const project = await c.project.create({ data: { orgId, name: "P" } });
  return c.repository.create({ data: { orgId, projectId: project.id, name: "r", source: "github", location, visibility } });
}

beforeEach(() => vi.stubEnv("OSS_MODE_ENABLED", "true"));
afterEach(() => vi.unstubAllEnvs());

describe("schema defaults", () => {
  it("defaults new orgs to TEAM and new repos to PRIVATE, and persists the new columns", async () => {
    await runInTransaction(async (tx) => {
      const org = await tx.organisation.create({ data: { name: "Legacy", slug: `oss-legacy-${tag()}` } });
      const project = await tx.project.create({ data: { orgId: org.id, name: "P" } });
      const repo = await tx.repository.create({
        data: { orgId: org.id, projectId: project.id, name: "r", source: "github", location: "a/b", githubRepoId: "123", sizeKb: 42 },
      });
      expect((await tx.organisation.findUniqueOrThrow({ where: { id: org.id } })).kind).toBe("TEAM");
      const read = await tx.repository.findUniqueOrThrow({ where: { id: repo.id } });
      expect(read).toMatchObject({ visibility: "PRIVATE", githubRepoId: "123", sizeKb: 42 });
    });
  });

  it("allows one PUBLIC_SHARED copy per (source, location, branch) but any number of PRIVATE copies", async () => {
    const attempt = runInTransaction(async (tx) => {
      const [a, b] = [await mkOrg(tx, "TEAM"), await mkOrg(tx, "TEAM")];
      await mkRepo(tx, a.id, "PRIVATE", "acme/dup");
      await mkRepo(tx, b.id, "PRIVATE", "acme/dup");
      await mkRepo(tx, a.id, "PUBLIC_SHARED", "acme/dup");
      await mkRepo(tx, b.id, "PUBLIC_SHARED", "acme/dup"); // violates the partial unique index
    });
    await expect(attempt).rejects.toMatchObject({ code: "P2002" });
  });
});

describe("OSS_MODE_ENABLED", () => {
  it("is off when unset or false, on when true, and rejects other values", () => {
    vi.stubEnv("OSS_MODE_ENABLED", "");
    expect(isOssModeEnabled()).toBe(false);
    vi.stubEnv("OSS_MODE_ENABLED", "false");
    expect(isOssModeEnabled()).toBe(false);
    vi.stubEnv("OSS_MODE_ENABLED", "true");
    expect(isOssModeEnabled()).toBe(true);
    vi.stubEnv("OSS_MODE_ENABLED", "yes");
    expect(() => isOssModeEnabled()).toThrow(/OSS_MODE_ENABLED/);
  });
});

describe("createPersonalOrgForUser", () => {
  it("creates a PERSONAL org with a slug signup can never produce and validates input", async () => {
    await runInTransaction(async (tx) => {
      const a = await createPersonalOrgForUser(tx, { displayName: "  Ada  " });
      const b = await createPersonalOrgForUser(tx, { displayName: "Ada" });
      expect(a.kind).toBe("PERSONAL");
      expect(a.slug).toMatch(/^_personal-[0-9a-f]{16}$/);
      expect(a.slug).not.toBe(b.slug);
      expect(await tx.organisation.findUniqueOrThrow({ where: { id: a.id } })).toMatchObject({ kind: "PERSONAL", name: "Ada (personal)" });
      await expect(createPersonalOrgForUser(tx, { displayName: "   " })).rejects.toThrow(/Display name is required/);
    });
  });
});

describe("canReadPublicRepo", () => {
  async function seed(tx: TestTransactionClient) {
    const system = await getOrCreateSystemOrg(tx);
    const publicRepo = await mkRepo(tx, system.id, "PUBLIC_SHARED");
    const systemPrivate = await mkRepo(tx, system.id, "PRIVATE");
    const personalOrg = await createPersonalOrgForUser(tx, { displayName: "Contributor" });
    const contributor = await mkUser(tx, personalOrg.id);
    const team = await mkOrg(tx, "TEAM");
    const teamOwner = await mkUser(tx, team.id);
    const teamRepo = await mkRepo(tx, team.id, "PRIVATE");
    // A team repo flagged PUBLIC_SHARED by mistake is still not the system org's, so it stays unreadable.
    const teamMisflagged = await mkRepo(tx, team.id, "PUBLIC_SHARED");
    return { publicRepo, systemPrivate, contributor, teamOwner, teamRepo, teamMisflagged };
  }

  it("lets a PERSONAL-org user read a SYSTEM-owned PUBLIC_SHARED repo", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx);
      expect(await canReadPublicRepo(tx, s.contributor, s.publicRepo.id)).toBe(true);
    });
  });

  it("never exposes team repos or non-shared system repos, even to their own org", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx);
      for (const user of [s.contributor, s.teamOwner]) {
        expect(await canReadPublicRepo(tx, user, s.teamRepo.id)).toBe(false);
        expect(await canReadPublicRepo(tx, user, s.teamMisflagged.id)).toBe(false);
        expect(await canReadPublicRepo(tx, user, s.systemPrivate.id)).toBe(false);
        expect(await canReadPublicRepo(tx, user, "missing")).toBe(false);
      }
    });
  });

  it("denies signed-out and deactivated users", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx);
      const gone = await tx.user.update({ where: { id: s.contributor.id }, data: { status: "DEACTIVATED" } });
      expect(await canReadPublicRepo(tx, null, s.publicRepo.id)).toBe(false);
      expect(await canReadPublicRepo(tx, gone, s.publicRepo.id)).toBe(false);
    });
  });

  it("denies everything when the flag is off", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx);
      vi.stubEnv("OSS_MODE_ENABLED", "false");
      expect(await canReadPublicRepo(tx, s.contributor, s.publicRepo.id)).toBe(false);
      vi.stubEnv("OSS_MODE_ENABLED", "");
      expect(await canReadPublicRepo(tx, s.contributor, s.publicRepo.id)).toBe(false);
    });
  });

  it("leaves org-scoped graphAccess unchanged: no access to the shared repo, cross-org still denied", async () => {
    await runInTransaction(async (tx) => {
      const s = await seed(tx);
      expect(await graphAccess(tx, s.teamOwner, s.teamRepo.id)).toBe("ok");
      expect(await graphAccess(tx, s.contributor, s.teamRepo.id)).toBe("not_found");
      expect(await graphAccess(tx, s.teamOwner, s.publicRepo.id)).toBe("not_found");
      expect(await graphAccess(tx, s.contributor, s.publicRepo.id)).toBe("not_found");
    });
  });
});

describe("getOrCreateSystemOrg", () => {
  it("returns the same single SYSTEM org under concurrent calls", async () => {
    const existed = await testDb.organisation.findUnique({ where: { slug: SYSTEM_ORG_SLUG } });
    try {
      const orgs = await Promise.all(Array.from({ length: 8 }, () => getOrCreateSystemOrg(testDb)));
      expect(new Set(orgs.map((o) => o.id)).size).toBe(1);
      expect(orgs[0].kind).toBe("SYSTEM");
      expect(await testDb.organisation.count({ where: { slug: SYSTEM_ORG_SLUG } })).toBe(1);
      expect((await getOrCreateSystemOrg(testDb)).id).toBe(orgs[0].id);
    } finally {
      if (!existed) await testDb.organisation.deleteMany({ where: { slug: SYSTEM_ORG_SLUG } });
    }
  });

  it("fails closed if the reserved slug belongs to a non-SYSTEM org", async () => {
    const attempt = runInTransaction(async (tx) => {
      await tx.organisation.deleteMany({ where: { slug: SYSTEM_ORG_SLUG } });
      await tx.organisation.create({ data: { name: "Impostor", slug: SYSTEM_ORG_SLUG, kind: "TEAM" } });
      await getOrCreateSystemOrg(tx);
    });
    await expect(attempt).rejects.toThrow(/not a SYSTEM org/);
  });
});

describe("retrieve stays org-scoped", () => {
  it("never returns shared public code to a team, nor team code to a contributor", async () => {
    const word = `zq${tag()}`;
    const existed = await testDb.organisation.findUnique({ where: { slug: SYSTEM_ORG_SLUG } });
    const system = await getOrCreateSystemOrg(testDb);
    const team = await mkOrg(testDb, "TEAM");
    const personal = await createPersonalOrgForUser(testDb, { displayName: "Contributor" });
    const projectIds: string[] = [];
    try {
      for (const [orgId, visibility] of [[system.id, "PUBLIC_SHARED"], [team.id, "PRIVATE"]] as const) {
        const repo = await mkRepo(testDb, orgId, visibility);
        projectIds.push(repo.projectId);
        const mod = await testDb.module.create({ data: { repoId: repo.id, name: "m", path: "src" } });
        await testDb.file.create({ data: { repoId: repo.id, moduleId: mod.id, path: `src/${visibility}.ts`, language: "ts", contentHash: "h", content: `export const ${word} = 1;` } });
        await testDb.chunk.create({ data: { id: `oss-${tag()}`, moduleId: mod.id, repoId: repo.id, title: word, filePath: `src/${visibility}.ts`, startLine: 1, endLine: 1, contentHash: "h" } });
      }
      const teamHits = await retrieve(team.id, word);
      expect(teamHits.map((h) => h.path)).toEqual(["src/PRIVATE.ts"]);
      expect(await retrieve(personal.id, word)).toEqual([]);
    } finally {
      await testDb.project.deleteMany({ where: { id: { in: projectIds } } });
      await testDb.organisation.deleteMany({ where: { id: { in: [team.id, personal.id] } } });
      if (!existed) await testDb.organisation.deleteMany({ where: { id: system.id } });
    }
  });
});
