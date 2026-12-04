import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { requireLearner } from "./access";

const created: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function signIn(role: string, githubUserId: string | null = null) {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `nextp-${s}` } });
  created.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: role, email: `${role}-${s}@example.test`, role, githubUserId } });
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}

async function redirectTarget(): Promise<string | null> {
  try {
    await requireLearner();
    return null;
  } catch (e) {
    const digest = (e as { digest?: string }).digest ?? "";
    if (!digest.startsWith("NEXT_REDIRECT")) throw e;
    return digest.split(";")[2];
  }
}

beforeEach(() => {
  sessionToken = undefined;
});
afterEach(async () => {
  if (created.length) await testDb.organisation.deleteMany({ where: { id: { in: created.splice(0) } } });
});

describe("/learn/next access (requireLearner)", () => {
  it("sends an unauthenticated visitor to login", async () => {
    expect(await redirectTarget()).toBe("/login");
  });

  it.each(["OWNER", "MANAGER", "MENTOR"])("sends the %s role to the dashboard", async (role) => {
    await signIn(role);
    expect(await redirectTarget()).toBe("/dashboard");
  });

  it("sends an unlinked candidate to connect GitHub", async () => {
    await signIn("CANDIDATE");
    expect(await redirectTarget()).toBe("/connect-github");
  });

  it("admits a candidate with GitHub linked", async () => {
    await signIn("CANDIDATE", `gh-${stamp()}`);
    expect(await redirectTarget()).toBeNull();
  });
});
