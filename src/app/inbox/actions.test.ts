import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

import { markAllRead, markRead } from "./actions";
import { parsePage } from "./page-param";

const created: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function makeUser(role: string, orgId?: string) {
  const s = stamp();
  const id = orgId ?? (await testDb.organisation.create({ data: { name: "Org", slug: `inboxa-${s}` } })).id;
  if (!orgId) created.push(id);
  return testDb.user.create({ data: { orgId: id, name: role, email: `${role}-${s}@example.test`, role } });
}
async function signInAs(userId: string) {
  sessionToken = newToken();
  await testDb.session.create({ data: { userId, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
}
const fd = (id?: string) => {
  const f = new FormData();
  if (id !== undefined) f.set("id", id);
  return f;
};
async function redirectOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? "";
    if (digest.startsWith("NEXT_REDIRECT")) return digest.split(";")[2];
    throw e;
  }
  throw new Error("expected a redirect");
}

beforeEach(() => {
  sessionToken = undefined;
});
afterEach(async () => {
  if (created.length) await testDb.organisation.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("inbox actions", () => {
  it("marks the caller's notification read and persists readAt", async () => {
    const mentor = await makeUser("MENTOR");
    const n = await testDb.notification.create({ data: { userId: mentor.id, title: "Help requested", body: "x" } });
    await signInAs(mentor.id);
    expect(await markRead(undefined, fd(n.id))).toEqual({ message: "Marked as read" });
    expect((await testDb.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).not.toBeNull();
    // second call is a no-op with an honest message
    expect(await markRead(undefined, fd(n.id))).toEqual({ error: "Already read or no longer exists" });
  });

  it("rejects a missing or oversized id", async () => {
    const mentor = await makeUser("MENTOR");
    await signInAs(mentor.id);
    expect(await markRead(undefined, fd())).toEqual({ error: "Invalid notification" });
    expect(await markRead(undefined, fd("x".repeat(65)))).toEqual({ error: "Invalid notification" });
  });

  it("redirects an unauthenticated caller to login", async () => {
    expect(await redirectOf(markRead(undefined, fd("anything")))).toBe("/login");
    expect(await redirectOf(markAllRead())).toBe("/login");
  });

  it("forbids candidates", async () => {
    const cand = await makeUser("CANDIDATE");
    const n = await testDb.notification.create({ data: { userId: cand.id, title: "t", body: "b" } });
    await signInAs(cand.id);
    expect(await redirectOf(markRead(undefined, fd(n.id)))).toBe("/learn");
    expect((await testDb.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
  });

  it("cannot mark another user's notification, in another org or the same org", async () => {
    const mentor = await makeUser("MENTOR");
    const sameOrgManager = await makeUser("MANAGER", mentor.orgId);
    const outsider = await makeUser("MANAGER");
    const n = await testDb.notification.create({ data: { userId: mentor.id, title: "t", body: "b" } });
    for (const u of [outsider, sameOrgManager]) {
      await signInAs(u.id);
      expect(await markRead(undefined, fd(n.id))).toEqual({ error: "Already read or no longer exists" });
    }
    expect((await testDb.notification.findUniqueOrThrow({ where: { id: n.id } })).readAt).toBeNull();
  });

  it("marks all of the caller's notifications read and leaves others alone", async () => {
    const manager = await makeUser("MANAGER");
    const other = await makeUser("MENTOR", manager.orgId);
    await testDb.notification.createMany({
      data: [
        { userId: manager.id, title: "a", body: "" },
        { userId: manager.id, title: "b", body: "" },
        { userId: other.id, title: "c", body: "" },
      ],
    });
    await signInAs(manager.id);
    expect(await markAllRead()).toEqual({ message: "Marked 2 as read" });
    expect(await testDb.notification.count({ where: { userId: manager.id, readAt: null } })).toBe(0);
    expect(await testDb.notification.count({ where: { userId: other.id, readAt: null } })).toBe(1);
    expect(await markAllRead()).toEqual({ message: "Nothing to mark" });
  });
});

describe("parsePage", () => {
  it("accepts positive integers and falls back to 1 otherwise", () => {
    expect(parsePage(undefined)).toBe(1);
    expect(parsePage("3")).toBe(3);
    for (const bad of ["0", "-2", "1.5", "abc", "100000"]) expect(parsePage(bad)).toBe(1);
  });
});
