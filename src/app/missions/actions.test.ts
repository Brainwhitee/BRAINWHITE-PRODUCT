import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() })); // framework cache, needs a request context

import { saveMission } from "./actions";

const created: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function makeOrg() {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `mact-${s}` } });
  created.push(org.id);
  const mk = (role: string) => testDb.user.create({ data: { orgId: org.id, name: role, email: `${role}-${s}@example.com`, role } });
  const [manager, mentor, candidate] = [await mk("MANAGER"), await mk("MENTOR"), await mk("CANDIDATE")];
  const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "api", source: "local", location: "x" } });
  return { org, manager, mentor, candidate, repo };
}
async function login(userId: string) {
  sessionToken = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
}
const form = (o: ReturnType<typeof makeOrg> extends Promise<infer T> ? T : never, extra: Record<string, string> = {}) => {
  const fd = new FormData();
  const base: Record<string, string> = {
    title: "Fix retries", repoId: o.repo.id, mentorId: o.mentor.id, pathId: "", taskTitle: "Retry webhooks",
    taskDescription: "Gives up after one failure", taskAcceptance: "Retries 3 times\n\n Has a test ",
    criteria: JSON.stringify([{ text: "Explains the call flow", required: true }]),
  };
  for (const [k, v] of Object.entries({ ...base, ...extra })) fd.set(k, v);
  return fd;
};
const redirectTarget = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest ?? "";
  }
  return "";
};

beforeEach(() => { sessionToken = undefined; });
afterEach(async () => {
  if (created.length) await testDb.organisation.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("saveMission action", () => {
  it("redirects an unauthenticated caller to login and writes nothing", async () => {
    const o = await makeOrg();
    expect(await redirectTarget(saveMission(undefined, form(o)))).toContain("/login");
    expect(await testDb.mission.count({ where: { orgId: o.org.id } })).toBe(0);
  });

  it("refuses mentor and candidate roles", async () => {
    const o = await makeOrg();
    for (const u of [o.mentor, o.candidate]) {
      await login(u.id);
      expect(await redirectTarget(saveMission(undefined, form(o)))).toMatch(/NEXT_REDIRECT/);
    }
    expect(await testDb.mission.count({ where: { orgId: o.org.id } })).toBe(0);
  });

  it("manager creates a draft (redirects to it, audited) and edits it; data persists", async () => {
    const o = await makeOrg();
    await login(o.manager.id);
    const digest = await redirectTarget(saveMission(undefined, form(o)));
    const row = await testDb.mission.findFirstOrThrow({ where: { orgId: o.org.id }, include: { criteria: true } });
    expect(digest).toContain(`/missions/${row.id}`);
    expect(row).toMatchObject({ status: "DRAFT", version: 1, ownerId: o.manager.id, taskAcceptance: JSON.stringify(["Retries 3 times", "Has a test"]) });
    expect(row.criteria).toHaveLength(1);
    expect(await testDb.auditLog.count({ where: { orgId: o.org.id, action: "mission.created", target: row.id } })).toBe(1);

    const r = await saveMission(undefined, form(o, { id: row.id, title: "Fix retries v2" }));
    expect(r).toMatchObject({ success: true });
    expect((await testDb.mission.findUniqueOrThrow({ where: { id: row.id } })).title).toBe("Fix retries v2");
    expect(await testDb.auditLog.count({ where: { orgId: o.org.id, action: "mission.updated", target: row.id } })).toBe(1);
  });

  it("returns a message for invalid input and unreadable rubric, and writes nothing", async () => {
    const o = await makeOrg();
    await login(o.manager.id);
    expect(await saveMission(undefined, form(o, { title: "x" }))).toMatchObject({ error: expect.any(String) });
    expect(await saveMission(undefined, form(o, { criteria: "{not json" }))).toMatchObject({ error: expect.stringContaining("rubric") });
    expect(await testDb.mission.count({ where: { orgId: o.org.id } })).toBe(0);
  });

  it("denies cross-org repository ids and cross-org edits", async () => {
    const a = await makeOrg();
    const b = await makeOrg();
    await login(a.manager.id);
    expect(await saveMission(undefined, form(a, { repoId: b.repo.id }))).toMatchObject({ error: expect.any(String) });
    expect(await testDb.mission.count({ where: { orgId: a.org.id } })).toBe(0);

    await redirectTarget(saveMission(undefined, form(a)));
    const mine = await testDb.mission.findFirstOrThrow({ where: { orgId: a.org.id } });
    await login(b.manager.id);
    expect(await saveMission(undefined, form(b, { id: mine.id, title: "Hijacked title" }))).toMatchObject({ error: "Mission not found" });
    expect((await testDb.mission.findUniqueOrThrow({ where: { id: mine.id } })).title).toBe("Fix retries");
  });
});
