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

async function makePathWithItem(orgId: string, title: string) {
  const path = await testDb.learningPath.create({ data: { orgId, title, createdBy: "test" } });
  const section = await testDb.pathSection.create({ data: { pathId: path.id, title: "Week 1" } });
  const item = await testDb.pathItem.create({
    data: { sectionId: section.id, type: "CONTENT", title: "Billing", body: "Read the billing docs." },
  });
  return { path, section, item };
}

async function makeOrgWithItem() {
  const s = stamp();
  const org = await testDb.organisation.create({ data: { name: "Org", slug: `chat-${s}` } });
  orgIds.push(org.id);
  const { path, section, item } = await makePathWithItem(org.id, "Onboarding");
  await testDb.handout.create({
    data: {
      orgId: org.id, pathId: path.id, filename: "billing.md", mime: "text/markdown", size: 10, storageKey: `k-${s}`,
      extractedText: "Invoices are generated nightly by the billing worker.",
    },
  });
  return { org, path, section, item };
}

async function assign(orgId: string, userId: string, pathId: string, status = "ACTIVE") {
  return testDb.assignment.create({
    data: { orgId, userId, pathId, pathVersion: 1, startDate: new Date(), status },
  });
}

async function login(orgId: string, role = "CANDIDATE") {
  const user = await testDb.user.create({ data: { orgId, name: role, email: `${role}-${stamp()}@example.com`, role } });
  userIds.push(user.id);
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}

function call(body: unknown, raw = false, headers: Record<string, string> = {}) {
  return POST(
    new NextRequest("http://localhost/api/chat", {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: raw ? (body as string) : JSON.stringify(body),
    })
  );
}

function callChunked(chunks: Uint8Array[]) {
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  const init = {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: stream,
    duplex: "half",
  } as ConstructorParameters<typeof NextRequest>[1];
  return POST(new NextRequest("http://localhost/api/chat", init));
}

beforeEach(() => {
  sessionToken = undefined;
  for (const k of ["NVIDIA_API_KEY", "NV_API_KEY", "GEMINI_API_KEY", "GROK_API_KEY", "XAI_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(k, "");
  vi.stubEnv("GROQ_API_KEY", "gk-test");
  fetchMock.mockReset();
  fetchMock.mockImplementation(async () =>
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
  it("answers, persists both messages and counts against the per-user limit for an assigned candidate", async () => {
    const { org, path, item } = await makeOrgWithItem();
    const user = await login(org.id);
    await assign(org.id, user.id, path.id);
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

  it("returns 413 for a declared body over the byte cap without parsing it", async () => {
    const { org, path, item } = await makeOrgWithItem();
    const user = await login(org.id);
    await assign(org.id, user.id, path.id);
    const res = await call(JSON.stringify({ itemId: item.id, question: "hi" }), true, {
      "content-length": String(65 * 1024),
    });
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await testDb.chatMessage.count({ where: { userId: user.id } })).toBe(0);
  });

  it("returns 413 while streaming a chunked body over the byte cap", async () => {
    const { org, path, item } = await makeOrgWithItem();
    const user = await login(org.id);
    await assign(org.id, user.id, path.id);
    const payload = JSON.stringify({ itemId: item.id, question: "hi" }) + " ".repeat(70 * 1024);
    const bytes = new TextEncoder().encode(payload);
    const chunks: Uint8Array[] = [];
    for (let i = 0; i < bytes.length; i += 8 * 1024) chunks.push(bytes.slice(i, i + 8 * 1024));

    const res = await callChunked(chunks);
    expect(res.status).toBe(413);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await testDb.chatMessage.count({ where: { userId: user.id } })).toBe(0);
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

  it("holds the cap when 20 requests arrive in parallel", async () => {
    const { org, path, item } = await makeOrgWithItem();
    const user = await login(org.id);
    await assign(org.id, user.id, path.id);
    await testDb.loginAttempt.create({ data: { key: `chat:user:${user.id}`, failures: 26, windowStartedAt: new Date() } });

    const responses = await Promise.all(
      Array.from({ length: 20 }, () => call({ itemId: item.id, question: "How are invoices generated?" }))
    );
    expect(responses.filter((r) => r.status === 200)).toHaveLength(4);
    expect(responses.filter((r) => r.status === 429)).toHaveLength(16);
    expect(await testDb.chatMessage.count({ where: { userId: user.id } })).toBe(8);
    const counter = await testDb.loginAttempt.findUniqueOrThrow({ where: { key: `chat:user:${user.id}` } });
    expect(counter.failures).toBe(46);
  });

  it("denies a candidate an item outside their assigned path and persists no chat", async () => {
    const { org, path } = await makeOrgWithItem();
    const { item: otherItem } = await makePathWithItem(org.id, "Other path");
    const user = await login(org.id);
    await assign(org.id, user.id, path.id);

    const res = await call({ itemId: otherItem.id, question: "How are invoices generated?" });
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await testDb.chatMessage.count({ where: { userId: user.id } })).toBe(0);
  });

  it("does not retrieve handouts from another path for a candidate", async () => {
    const { org, path, item } = await makeOrgWithItem();
    const other = await makePathWithItem(org.id, "Other path");
    await testDb.handout.create({
      data: {
        orgId: org.id, pathId: other.path.id, filename: "secret.md", mime: "text/markdown", size: 10,
        storageKey: `secret-${stamp()}`, extractedText: "The launch code is swordfish.",
      },
    });
    const user = await login(org.id);
    await assign(org.id, user.id, path.id);

    const res = await call({ itemId: item.id, question: "How are invoices generated and what is the launch code?" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(JSON.stringify(json)).not.toContain("swordfish");
    expect(json.citations.map((c: { path: string }) => c.path)).toEqual(["billing.md"]);
  });

  it("denies a candidate whose assignment is not ACTIVE", async () => {
    const { org, path, item } = await makeOrgWithItem();
    const user = await login(org.id);
    await assign(org.id, user.id, path.id, "COMPLETED");

    const res = await call({ itemId: item.id, question: "How are invoices generated?" });
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await testDb.chatMessage.count({ where: { userId: user.id } })).toBe(0);
  });

  it("denies asking about another org's item", async () => {
    const other = await makeOrgWithItem();
    const mine = await makeOrgWithItem();
    const user = await login(mine.org.id);
    await assign(mine.org.id, user.id, mine.path.id);
    const res = await call({ itemId: other.item.id, question: "How are invoices generated?" });
    expect(res.status).toBe(404);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(await testDb.chatMessage.count({ where: { userId: user.id } })).toBe(0);
  });

  it.each(["OWNER", "MANAGER", "MENTOR"])("keeps org-wide preview access for %s", async (role) => {
    const { org, item } = await makeOrgWithItem();
    const user = await login(org.id, role);
    const res = await call({ itemId: item.id, question: "How are invoices generated?" });
    expect(res.status).toBe(200);
    expect(await testDb.chatMessage.count({ where: { userId: user.id, itemId: item.id } })).toBe(2);
  });

  it("only updates feedback on the caller's own messages", async () => {
    const { org, item } = await makeOrgWithItem();
    const owner = await login(org.id);
    const msg = await testDb.chatMessage.create({ data: { userId: owner.id, itemId: item.id, role: "assistant", content: "a" } });
    await login(org.id);
    expect((await call({ action: "feedback", id: msg.id, value: 1 })).status).toBe(200);
    expect((await testDb.chatMessage.findUnique({ where: { id: msg.id } }))?.feedback).toBe(0);
  });

  it("falls back to a retrieval-only answer when the model fails", async () => {
    const { org, path, item } = await makeOrgWithItem();
    const user = await login(org.id);
    await assign(org.id, user.id, path.id);
    vi.spyOn(console, "warn").mockImplementation(() => {});
    fetchMock.mockImplementation(async () => new Response("down", { status: 503 }));
    const res = await call({ itemId: item.id, question: "How are invoices generated?" });
    expect(res.status).toBe(200);
    const json = await res.json();
    expect(typeof json.answer).toBe("string");
    expect(json.answer.length).toBeGreaterThan(0);
  });
});
