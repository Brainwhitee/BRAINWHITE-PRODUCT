import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { POST } from "./route";

// Only the provider HTTP boundary (global fetch) is mocked. Auth, rate limit, retrieval and persistence are real.
const fetchMock = vi.fn<typeof fetch>();
const orgIds: string[] = [];
const userIds: string[] = [];
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;

async function makeOrgWithItem() {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `chat-${s}` } });
  orgIds.push(org.id);
  const path = await testDb.learningPath.create({ data: { orgId: org.id, title: "Onboarding", createdBy: "test" } });
  const section = await testDb.pathSection.create({ data: { pathId: path.id, title: "Week 1" } });
  const item = await testDb.pathItem.create({ data: { sectionId: section.id, type: "CONTENT", title: "Billing", body: "Read the billing docs." } });
  await testDb.handout.create({
    data: {
      orgId: org.id, pathId: path.id, filename: "billing.md", mime: "text/markdown", size: 10, storageKey: `k-${s}`,
      extractedText: "Invoices are generated nightly by the billing worker.",
    },
  });
  return { org, item };
}

async function login(orgId: string, role = "CANDIDATE") {
  const user = await testDb.user.create({ data: { orgId, name: role, email: `${role}-${stamp()}@example.com`, role } });
  userIds.push(user.id);
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}

function call(body: unknown, raw = false) {
  return POST(
    new NextRequest("http://localhost/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: raw ? (body as string) : JSON.stringify(body),
    })
  );
}

beforeEach(() => {
  sessionToken = undefined;
  for (const k of ["NVIDIA_API_KEY", "NV_API_KEY", "GEMINI_API_KEY", "GROK_API_KEY", "XAI_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(k, "");
  vi.stubEnv("GROQ_API_KEY", "gk-test");
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(
    new Response(JSON.stringify({ choices: [{ message: { content: "Invoices run nightly [1]." } }], usage: { prompt_tokens: 100, completion_tokens: 10 } }))
  );
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "info").mockImplementation(() => {});
});

afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (userIds.length) {
    await testDb.chatMessage.deleteMany({ where: { userId: { in: userIds } } });
    await testDb.loginAttempt.deleteMany({ where: { key: { in: userIds.map((id) => `chat:user:${id}`) } } });
    userIds.length = 0;
  }
  if (orgIds.length) await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("POST /api/chat", () => {
  it("answers, persists both messages and counts against the per-user limit", async () => {
    const { org, item } = await makeOrgWithItem();
    const user = await login(org.id);
    const res = await call({ itemId: item.id, question: "How are invoices generated?" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(json.answer).toContain("Invoices run nightly");
    expect(json.citations[0]).toMatchObject({ kind: "handout", path: "billing.md" });
    expect(fetchMock).toHaveBeenCalledTimes(1);

    const rows = await testDb.chatMessage.findMany({ where: { userId: user.id, itemId: item.id }, orderBy: { ts: "asc" } });
    expect(rows.map((r) => r.role)).toEqual(["user", "assistant"]);
    expect(rows[1].id).toBe(json.id);
    const counter = await testDb.loginAttempt.findUnique({ where: { key: `chat:user:${user.id}` } });
    expect(counter?.failures).toBe(1);
  });

  it("returns 401 when not logged in", async () => {
    const res = await call({ itemId: "x", question: "hi" });
    expect(res.status).toBe(401);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 400 for malformed JSON", async () => {
    const { org } = await makeOrgWithItem();
    await login(org.id);
    expect((await call("{oops", true)).status).toBe(400);
  });

  it.each([
    ["missing question", { itemId: "abc" }],
    ["blank question", { itemId: "abc", question: "   " }],
    ["question too long", { itemId: "abc", question: "x".repeat(2001) }],
    ["missing itemId", { question: "hi" }],
    ["bad selection", { itemId: "abc", question: "hi", selection: { path: "a.ts", start: "1", end: 2, text: "x" } }],
    ["bad feedback value", { action: "feedback", id: "abc", value: 5 }],
  ])("returns 400 for %s", async (_label, body) => {
    const { org } = await makeOrgWithItem();
    await login(org.id);
    const res = await call(body);
    expect(res.status).toBe(400);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("returns 429 once the per-user limit is used up, without calling the model", async () => {
    const { org, item } = await makeOrgWithItem();
    const user = await login(org.id);
    await testDb.loginAttempt.create({ data: { key: `chat:user:${user.id}`, failures: 30, windowStartedAt: new Date() } });
    const res = await call({ itemId: item.id, question: "How are invoices generated?" });
    expect(res.status).toBe(429);
    expect(res.headers.get("Retry-After")).toBeTruthy();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await testDb.chatMessage.count({ where: { userId: user.id } })).toBe(0);
  });

  it("denies asking about another org's item", async () => {
    const other = await makeOrgWithItem();
    const mine = await makeOrgWithItem();
    const user = await login(mine.org.id);
    const res = await call({ itemId: other.item.id, question: "How are invoices generated?" });
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await testDb.chatMessage.count({ where: { userId: user.id } })).toBe(0);
  });

  it("only updates feedback on the caller's own messages", async () => {
    const { org, item } = await makeOrgWithItem();
    const owner = await login(org.id);
    const msg = await testDb.chatMessage.create({ data: { userId: owner.id, itemId: item.id, role: "assistant", content: "a" } });
    await login(org.id);
    expect((await call({ action: "feedback", id: msg.id, value: 1 })).status).toBe(200);
    expect((await testDb.chatMessage.findUnique({ where: { id: msg.id } }))?.feedback).toBe(0);
  });

  it("stamps code citations with the short analysed commit, and leaves handouts without one", async () => {
    const { org, item } = await makeOrgWithItem();
    await login(org.id);
    const project = await testDb.project.create({ data: { orgId: org.id, name: "App" } });
    const repo = await testDb.repository.create({
      data: { orgId: org.id, projectId: project.id, name: "billing", source: "github", location: "acme/billing", lastSyncedSha: "abcdef1234567890" },
    });
    const mod = await testDb.module.create({ data: { repoId: repo.id, name: "billing", path: "src/billing" } });
    await testDb.file.create({
      data: { repoId: repo.id, moduleId: mod.id, path: "src/billing/invoices.ts", language: "typescript", contentHash: "h", content: "export function generateInvoices() {}\n" },
    });
    await testDb.chunk.create({
      data: { id: `chunk-${stamp()}`, moduleId: mod.id, repoId: repo.id, title: "generateInvoices", filePath: "src/billing/invoices.ts", startLine: 1, endLine: 1, contentHash: "h" },
    });
    const res = await call({ itemId: item.id, question: "How are invoices generated?" });
    expect(res.status).toBe(200);
    const json = await res.json();
    const code = json.citations.find((c: { kind: string }) => c.kind === "code");
    const handout = json.citations.find((c: { kind: string }) => c.kind === "handout");
    expect(code).toMatchObject({ path: "src/billing/invoices.ts", commit: "abcdef1" });
    expect(handout.commit).toBeUndefined();
    const stored = await testDb.chatMessage.findUnique({ where: { id: json.id } });
    expect(JSON.parse(stored!.citations).find((c: { kind: string }) => c.kind === "code").commit).toBe("abcdef1");
  });

  it("falls back to a retrieval-only answer when the model fails", async () => {
    const { org, item } = await makeOrgWithItem();
    await login(org.id);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockImplementation(async () => new Response("down", { status: 503 }));
    const res = await call({ itemId: item.id, question: "How are invoices generated?" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(typeof json.answer).toBe("string");
    expect(json.answer.length).toBeGreaterThan(0);
  });
});
