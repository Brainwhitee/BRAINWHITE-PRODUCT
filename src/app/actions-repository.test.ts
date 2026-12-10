import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
class Redirected extends Error {
  constructor(readonly to: string) {
    super(`redirect:${to}`);
  }
}
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Redirected(to);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
// The post-create sync downloads from GitHub; the network boundary is not under test here.
const sync = vi.hoisted(() => vi.fn());
vi.mock("@/lib/analyser/pipeline", () => ({ syncRepository: sync }));

import { addRepository } from "./actions";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function login(tag: string, role: string, orgId?: string) {
  let org = orgId ? await testDb.organisation.findUniqueOrThrow({ where: { id: orgId } }) : null;
  if (!org) {
    org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `repo-${run}-${tag}` } });
    orgIds.push(org.id);
  }
  const user = await testDb.user.create({ data: { orgId: org.id, name: tag, email: `${tag}-${run}-${n++}@example.test`, role } });
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return org;
}

const form = (over: Record<string, string> = {}) => {
  const fd = new FormData();
  for (const [k, v] of Object.entries({ projectName: "Proj", source: "github", location: "octo/hello", branch: "main", ...over })) fd.set(k, v);
  return fd;
};
const add = async (over?: Record<string, string>) => {
  try {
    return await addRepository({}, form(over));
  } catch (e) {
    if (e instanceof Redirected) return { redirected: e.to };
    throw e;
  }
};

beforeEach(() => {
  sessionToken = undefined;
  sync.mockReset();
  sync.mockResolvedValue("");
});
afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("addRepository location validation", () => {
  it("stores a valid owner/name for the caller's org and redirects", async () => {
    const org = await login("ok", "OWNER");
    const res = await add({ location: " octo/hello.js " });
    expect(res).toMatchObject({ redirected: expect.stringMatching(/^\/projects\/repos\//) });
    const rows = await testDb.repository.findMany({ where: { orgId: org.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ location: "octo/hello.js", source: "github", name: "hello.js" });
  });

  it.each([
    "octo", "../x", "x/..", "./.", "../..", "../../orgs/x", "octo/hello/extra", "octo/he llo", "octo/hello?x=1",
    "octo/hello#x", "https://github.com/octo/hello", "octo\\hello", "octo/%2e%2e",
  ])("rejects github location %j and stores nothing", async (location) => {
    const org = await login(`bad${n}`, "OWNER");
    const res = await add({ location });
    expect(res).toEqual({ error: "GitHub location must look like owner/name" });
    expect(await testDb.repository.count({ where: { orgId: org.id } })).toBe(0);
    expect(await testDb.project.count({ where: { orgId: org.id } })).toBe(0);
    expect(sync).not.toHaveBeenCalled();
  });

  it("denies a candidate and an unauthenticated caller", async () => {
    const org = await login("cand", "CANDIDATE");
    expect(await add()).toEqual({ redirected: "/learn" });
    sessionToken = undefined;
    expect(await add()).toMatchObject({ redirected: expect.stringMatching(/^\/(login|signup)/) });
    expect(await testDb.repository.count({ where: { orgId: org.id } })).toBe(0);
  });

  it("scopes the new repository to the caller's org, never another org", async () => {
    const a = await login("xa", "OWNER");
    const b = await login("xb", "OWNER");
    await add({ location: "octo/hello" });
    expect(await testDb.repository.count({ where: { orgId: a.id } })).toBe(0);
    expect(await testDb.repository.count({ where: { orgId: b.id } })).toBe(1);
  });
});