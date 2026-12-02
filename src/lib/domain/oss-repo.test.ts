import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomBytes } from "crypto";
import { runInTransaction, testDb, type TestTransactionClient } from "tests/setup";
import { encrypt } from "@/lib/crypto";
import { getOrCreateSystemOrg, SYSTEM_ORG_SLUG } from "@/lib/domain/oss";
import { OSS_SYNC_JOB_TYPE, OSS_USER_HOURLY_REQUESTS, requestPublicRepoTx } from "@/lib/domain/oss-repo";

type Client = TestTransactionClient | typeof testDb;
const tag = () => randomBytes(5).toString("hex");
const TOKEN = "gho_testtoken123";

// GitHub HTTP is the only mocked boundary. Unknown repos answer 404, like GitHub does for private ones.
function fakeGithub(repos: Record<string, Record<string, unknown>>) {
  const calls: { url: string; auth: string | null }[] = [];
  const fetchImpl = (async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    calls.push({ url: u, auth: new Headers(init?.headers).get("authorization") });
    const body = repos[u.replace("https://api.github.com/repos/", "")];
    if (!body) return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
    return new Response(JSON.stringify(body), { status: 200 });
  }) as typeof fetch;
  return { fetchImpl, calls };
}
const ghRepo = (fullName: string, over: Record<string, unknown> = {}) => ({
  id: Number.parseInt(randomBytes(3).toString("hex"), 16), full_name: fullName, private: false, visibility: "public",
  archived: false, disabled: false, size: 1024, default_branch: "main", ...over,
});

async function mkUser(c: Client, opts: { linked?: boolean; kind?: "TEAM" | "PERSONAL" } = {}) {
  const t = tag();
  const org = await c.organisation.create({ data: { name: `oss-req ${t}`, slug: `oss-req-${t}`, kind: opts.kind ?? "PERSONAL" } });
  const linked = opts.linked ?? true;
  const user = await c.user.create({
    data: {
      orgId: org.id, name: "Contributor", email: `oss-req-${t}@example.com`, role: "OWNER",
      ...(linked ? { githubUserId: `gh-${t}`, githubUsername: `gh${t}`, githubTokenEnc: encrypt(TOKEN) } : {}),
    },
  });
  return { org, user };
}

beforeEach(() => {
  vi.stubEnv("OSS_MODE_ENABLED", "true");
  vi.stubEnv("OSS_MAX_REPO_MB", "");
  vi.stubEnv("OSS_DAILY_NEW_REPOS", "1000");
});
afterEach(() => vi.unstubAllEnvs());

describe("requestPublicRepoTx", () => {
  it("creates one SYSTEM-owned shared repo and one queued repo.sync job, using the user's own token", async () => {
    await runInTransaction(async (tx) => {
      const name = `Acme/Widget-${tag()}`;
      const gh = fakeGithub({ [name.toLowerCase()]: ghRepo(name, { size: 2048, default_branch: "trunk" }) });
      const { user } = await mkUser(tx);
      const res = await requestPublicRepoTx(tx, user, `  ${name} `, { fetchImpl: gh.fetchImpl });
      expect(res).toMatchObject({ ok: true, data: { created: true, jobStatus: "QUEUED" } });
      if (!res.ok) return;
      expect(gh.calls).toEqual([{ url: `https://api.github.com/repos/${name.toLowerCase()}`, auth: `Bearer ${TOKEN}` }]);

      const system = await getOrCreateSystemOrg(tx);
      const repo = await tx.repository.findUniqueOrThrow({ where: { id: res.data.repositoryId } });
      expect(repo).toMatchObject({ orgId: system.id, visibility: "PUBLIC_SHARED", source: "github", location: name.toLowerCase(), branch: "trunk", sizeKb: 2048 });
      expect(repo.githubRepoId).toMatch(/^\d+$/);
      const job = await tx.job.findUniqueOrThrow({ where: { id: res.data.jobId } });
      expect(job).toMatchObject({ orgId: system.id, type: OSS_SYNC_JOB_TYPE, idempotencyKey: `oss.index:${name.toLowerCase()}`, status: "QUEUED" });
      expect(JSON.parse(job.payload)).toEqual({ repositoryId: repo.id });
      const logs = await tx.auditLog.findMany({ where: { orgId: system.id, actorId: user.id } });
      expect(logs.map((l) => [l.action, l.target])).toEqual([["oss.repo_requested", `${name.toLowerCase()}@trunk:created`]]);
    });
  });

  it("reuses the shared repo and job on a second request, by another user, without spending quota", async () => {
    await runInTransaction(async (tx) => {
      const name = `acme/reuse-${tag()}`;
      const gh = fakeGithub({ [name]: ghRepo(name) });
      const a = await mkUser(tx);
      const b = await mkUser(tx);
      const first = await requestPublicRepoTx(tx, a.user, name, gh);
      const second = await requestPublicRepoTx(tx, b.user, name.toUpperCase(), gh);
      expect(second).toMatchObject({ ok: true, data: { created: false } });
      if (!first.ok || !second.ok) throw new Error("expected both requests to succeed");
      expect(second.data.repositoryId).toBe(first.data.repositoryId);
      expect(second.data.jobId).toBe(first.data.jobId);
      expect(await tx.repository.count({ where: { location: name } })).toBe(1);
      expect(await tx.job.count({ where: { idempotencyKey: `oss.index:${name}` } })).toBe(1);
      expect(await tx.loginAttempt.findUnique({ where: { key: `oss:new-repo:user:${b.user.id}` } })).toBeNull();
    });
  });

  it("refuses private, archived, disabled and oversized repos and creates nothing", async () => {
    await runInTransaction(async (tx) => {
      vi.stubEnv("OSS_MAX_REPO_MB", "10");
      const t = tag();
      const gh = fakeGithub({
        [`acme/private-${t}`]: ghRepo(`acme/private-${t}`, { private: true, visibility: "private" }),
        [`acme/internal-${t}`]: ghRepo(`acme/internal-${t}`, { visibility: "internal" }),
        [`acme/archived-${t}`]: ghRepo(`acme/archived-${t}`, { archived: true }),
        [`acme/disabled-${t}`]: ghRepo(`acme/disabled-${t}`, { disabled: true }),
        [`acme/big-${t}`]: ghRepo(`acme/big-${t}`, { size: 10 * 1024 + 1 }),
      });
      const { user } = await mkUser(tx);
      const expectations: [string, string][] = [
        [`acme/private-${t}`, "private"], [`acme/internal-${t}`, "private"], [`acme/archived-${t}`, "archived"],
        [`acme/disabled-${t}`, "archived"], [`acme/big-${t}`, "too_large"], [`acme/missing-${t}`, "not_found"],
      ];
      for (const [name, code] of expectations) {
        expect(await requestPublicRepoTx(tx, user, name, gh)).toMatchObject({ ok: false, code });
      }
      expect(await tx.repository.count({ where: { location: { contains: t } } })).toBe(0);
      expect(await tx.job.count({ where: { idempotencyKey: { contains: t } } })).toBe(0);
      const system = await getOrCreateSystemOrg(tx);
      expect(await tx.auditLog.count({ where: { orgId: system.id, actorId: user.id, action: "oss.repo_request_denied" } })).toBe(6);
    });
  });

  it("rejects invalid input before calling GitHub", async () => {
    await runInTransaction(async (tx) => {
      const gh = fakeGithub({});
      const { user } = await mkUser(tx);
      for (const bad of ["", "acme", "acme/..", "../etc/passwd", "acme/x/y", "-acme/x", "acme/x?y=1", 42, null]) {
        expect(await requestPublicRepoTx(tx, user, bad, gh)).toMatchObject({ ok: false, code: "invalid" });
      }
      expect(gh.calls).toHaveLength(0);
    });
  });

  it("refuses when the flag is off, when signed out or deactivated, and when GitHub is not linked", async () => {
    await runInTransaction(async (tx) => {
      const name = `acme/gate-${tag()}`;
      const gh = fakeGithub({ [name]: ghRepo(name) });
      const linked = await mkUser(tx);
      const unlinked = await mkUser(tx, { linked: false });
      expect(await requestPublicRepoTx(tx, null, name, gh)).toMatchObject({ ok: false, code: "unauthenticated" });
      expect(await requestPublicRepoTx(tx, { ...linked.user, status: "DEACTIVATED" }, name, gh)).toMatchObject({ ok: false, code: "unauthenticated" });
      expect(await requestPublicRepoTx(tx, unlinked.user, name, gh)).toMatchObject({ ok: false, code: "not_linked" });
      expect(await requestPublicRepoTx(tx, { ...linked.user, githubTokenEnc: "garbage" }, name, gh)).toMatchObject({ ok: false, code: "github_auth" });
      vi.stubEnv("OSS_MODE_ENABLED", "false");
      expect(await requestPublicRepoTx(tx, linked.user, name, gh)).toMatchObject({ ok: false, code: "disabled" });
      expect(gh.calls).toHaveLength(0);
      expect(await tx.repository.count({ where: { location: name } })).toBe(0);
    });
  });

  it("allows 3 new repos per user per day, then refuses; reuse still works", async () => {
    await runInTransaction(async (tx) => {
      const t = tag();
      const names = [1, 2, 3, 4].map((n) => `acme/q${n}-${t}`);
      const gh = fakeGithub(Object.fromEntries(names.map((n) => [n, ghRepo(n)])));
      const { user } = await mkUser(tx);
      for (const n of names.slice(0, 3)) expect(await requestPublicRepoTx(tx, user, n, gh)).toMatchObject({ ok: true });
      expect(await requestPublicRepoTx(tx, user, names[3], gh)).toMatchObject({ ok: false, code: "user_quota" });
      expect(await requestPublicRepoTx(tx, user, names[0], gh)).toMatchObject({ ok: true, data: { created: false } });
      expect(await tx.repository.count({ where: { location: { contains: t } } })).toBe(3);
    });
  });

  it("enforces the global daily cap on new shared repos", async () => {
    await runInTransaction(async (tx) => {
      const system = await getOrCreateSystemOrg(tx);
      const recent = await tx.project.count({ where: { orgId: system.id, createdAt: { gte: new Date(Date.now() - 86_400_000) } } });
      vi.stubEnv("OSS_DAILY_NEW_REPOS", String(recent + 1));
      const t = tag();
      const gh = fakeGithub({ [`acme/g1-${t}`]: ghRepo(`acme/g1-${t}`), [`acme/g2-${t}`]: ghRepo(`acme/g2-${t}`) });
      const a = await mkUser(tx);
      const b = await mkUser(tx);
      expect(await requestPublicRepoTx(tx, a.user, `acme/g1-${t}`, gh)).toMatchObject({ ok: true });
      expect(await requestPublicRepoTx(tx, b.user, `acme/g2-${t}`, gh)).toMatchObject({ ok: false, code: "global_quota" });
      vi.stubEnv("OSS_DAILY_NEW_REPOS", "zero");
      await expect(requestPublicRepoTx(tx, b.user, `acme/g2-${t}`, gh)).rejects.toThrow(/OSS_DAILY_NEW_REPOS/);
    });
  });

  it("leaves the requester's TEAM org untouched", async () => {
    await runInTransaction(async (tx) => {
      const name = `acme/team-${tag()}`;
      const gh = fakeGithub({ [name]: ghRepo(name) });
      const { org, user } = await mkUser(tx, { kind: "TEAM" });
      const res = await requestPublicRepoTx(tx, user, name, gh);
      expect(res.ok).toBe(true);
      expect(await tx.project.count({ where: { orgId: org.id } })).toBe(0);
      expect(await tx.repository.count({ where: { orgId: org.id } })).toBe(0);
      expect(await tx.job.count({ where: { orgId: org.id } })).toBe(0);
      expect(await tx.auditLog.count({ where: { orgId: org.id } })).toBe(0);
      expect(await tx.organisation.findUniqueOrThrow({ where: { id: org.id } })).toMatchObject({ kind: "TEAM" });
    });
  });

  it("allows 30 requests per user per hour, then refuses before calling GitHub or writing an audit row", async () => {
    await runInTransaction(async (tx) => {
      const name = `acme/limit-${tag()}`;
      const gh = fakeGithub({ [name]: ghRepo(name) });
      const { user } = await mkUser(tx);
      const other = await mkUser(tx);
      const key = `oss:repo-request:user:${user.id}`;
      expect(await requestPublicRepoTx(tx, user, name, gh)).toMatchObject({ ok: true });
      expect(await tx.loginAttempt.findUniqueOrThrow({ where: { key } })).toMatchObject({ failures: 1 });
      // Invalid input counts too: the limit applies to every call, not only to successful ones.
      for (let i = 0; i < OSS_USER_HOURLY_REQUESTS - 1; i++) {
        expect(await requestPublicRepoTx(tx, user, "not a repo", gh)).toMatchObject({ ok: false, code: "invalid" });
      }
      const system = await getOrCreateSystemOrg(tx);
      const auditBefore = await tx.auditLog.count({ where: { orgId: system.id, actorId: user.id } });
      const callsBefore = gh.calls.length;
      const limited = await requestPublicRepoTx(tx, user, name, gh);
      expect(limited).toMatchObject({ ok: false, code: "rate_limited" });
      expect(gh.calls).toHaveLength(callsBefore);
      expect(await tx.auditLog.count({ where: { orgId: system.id, actorId: user.id } })).toBe(auditBefore);
      expect(await tx.loginAttempt.findUniqueOrThrow({ where: { key } })).toMatchObject({ failures: OSS_USER_HOURLY_REQUESTS + 1 });
      // Another user is unaffected.
      expect(await requestPublicRepoTx(tx, other.user, name, gh)).toMatchObject({ ok: true });
    });
  });

  it("reports a GitHub rate limit on the user's token without suggesting a server token", async () => {
    await runInTransaction(async (tx) => {
      const { user } = await mkUser(tx);
      const fetchImpl = (async () =>
        new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
          status: 403,
          headers: { "x-ratelimit-remaining": "0", "x-ratelimit-reset": String(Math.floor(Date.now() / 1000) + 3600) },
        })) as typeof fetch;
      const res = await requestPublicRepoTx(tx, user, `acme/rl-${tag()}`, { fetchImpl });
      expect(res).toMatchObject({ ok: false, code: "github_unavailable", error: "Your GitHub account has reached its API rate limit. Try again later." });
      expect(JSON.stringify(res)).not.toContain("GITHUB_TOKEN");
    });
  });
});

describe("requestPublicRepoTx concurrency", () => {
  it("creates exactly one shared repo, one project and one job under concurrent requests", async () => {
    const existed = await testDb.organisation.findUnique({ where: { slug: SYSTEM_ORG_SLUG } });
    const name = `acme/race-${tag()}`;
    const gh = fakeGithub({ [name]: ghRepo(name) });
    const users = await Promise.all(Array.from({ length: 6 }, () => mkUser(testDb)));
    try {
      const results = await Promise.all(users.map(({ user }) => requestPublicRepoTx(testDb, user, name, gh)));
      expect(results.every((r) => r.ok)).toBe(true);
      const ids = new Set(results.map((r) => (r.ok ? r.data.repositoryId : "")));
      const jobIds = new Set(results.map((r) => (r.ok ? r.data.jobId : "")));
      expect(ids.size).toBe(1);
      expect(jobIds.size).toBe(1);
      expect(results.filter((r) => r.ok && r.data.created)).toHaveLength(1);
      expect(await testDb.repository.count({ where: { location: name } })).toBe(1);
      expect(await testDb.project.count({ where: { name } })).toBe(1);
      expect(await testDb.job.count({ where: { idempotencyKey: `oss.index:${name}` } })).toBe(1);
    } finally {
      const system = await testDb.organisation.findUnique({ where: { slug: SYSTEM_ORG_SLUG } });
      const userIds = users.map((u) => u.user.id);
      await testDb.loginAttempt.deleteMany({
        where: { key: { in: userIds.flatMap((id) => [`oss:new-repo:user:${id}`, `oss:repo-request:user:${id}`]) } },
      });
      await testDb.organisation.deleteMany({ where: { id: { in: users.map((u) => u.org.id) } } });
      if (system) {
        await testDb.job.deleteMany({ where: { orgId: system.id, idempotencyKey: `oss.index:${name}` } });
        await testDb.project.deleteMany({ where: { orgId: system.id, name } });
        await testDb.auditLog.deleteMany({ where: { orgId: system.id, actorId: { in: userIds } } });
        if (!existed) await testDb.organisation.deleteMany({ where: { id: system.id } });
      }
    }
  });
});
