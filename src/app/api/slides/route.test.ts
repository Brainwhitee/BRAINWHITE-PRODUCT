import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));
const ai = vi.hoisted(() => ({ callAi: vi.fn(), isAiConfigured: vi.fn() }));
vi.mock("@/lib/ai", () => ai);

import { GET, POST } from "./route";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
let n = 0;

async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `sld-${run}-${tag}` } });
  orgIds.push(org.id);
  const login = async (role: string) => {
    const user = await testDb.user.create({ data: { orgId: org.id, name: `${tag}-${role}`, email: `${tag}-${role}-${run}-${n++}@example.test`, role } });
    sessionToken = newToken();
    await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
    return user;
  };
  const deck = async (userId: string, title = `Deck ${tag}`) =>
    testDb.slideDeck.create({ data: { orgId: org.id, userId, title, slides: "[]" } });
  return { org, login, deck };
}

const post = (body: unknown) =>
  POST(new Request("http://localhost/api/slides", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

const goodDeck = {
  title: "Webhooks",
  description: "d",
  slides: [
    { type: "title", title: "Webhooks", content: "Intro", order: 1 },
    { type: "content", title: "Retries", content: "a\nb", order: 2 },
  ],
};

beforeEach(() => {
  sessionToken = undefined;
  ai.callAi.mockReset();
  ai.isAiConfigured.mockReset();
  ai.isAiConfigured.mockReturnValue(true);
  ai.callAi.mockResolvedValue({ text: JSON.stringify(goodDeck) });
});

afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});


describe("POST /api/slides", () => {
  it("generates, stores and returns a deck for staff, scoped to their org and user", async () => {
    const { org, login } = await makeOrg("ok");
    const user = await login("MENTOR");
    const res = await post({ topic: "Webhook retries", audience: "managers", slideCount: 5 });
    expect(res.status).toBe(200);
    const { deck } = await res.json();
    const row = await testDb.slideDeck.findUniqueOrThrow({ where: { id: deck.id } });
    expect(row.orgId).toBe(org.id);
    expect(row.userId).toBe(user.id);
    expect(row.title).toBe("Webhooks");
    expect(JSON.parse(row.slides)).toHaveLength(2);
    expect(JSON.parse(ai.callAi.mock.calls[0][0].messages[1].content)).toMatchObject({ topic: "Webhook retries", audience: "managers", slideCount: 5 });
  });

  it("returns 401 when not signed in and generates nothing", async () => {
    const res = await post({ topic: "Webhook retries" });
    expect(res.status).toBe(401);
    expect(ai.callAi).not.toHaveBeenCalled();
  });

  it("returns 403 for a candidate and generates nothing", async () => {
    const { org, login } = await makeOrg("cand");
    await login("CANDIDATE");
    const res = await post({ topic: "Webhook retries" });
    expect(res.status).toBe(403);
    expect(ai.callAi).not.toHaveBeenCalled();
    expect(await testDb.slideDeck.count({ where: { orgId: org.id } })).toBe(0);
  });

  it.each([
    ["missing topic", {}],
    ["short topic", { topic: "ab" }],
    ["topic too long", { topic: "x".repeat(201) }],
    ["bad audience", { topic: "Webhooks", audience: "everyone" }],
    ["slideCount too high", { topic: "Webhooks", slideCount: 500 }],
    ["slideCount not an integer", { topic: "Webhooks", slideCount: "7" }],
  ])("rejects %s with 400", async (_l, body) => {
    const { org, login } = await makeOrg("val");
    await login("OWNER");
    const res = await post(body);
    expect(res.status).toBe(400);
    expect(ai.callAi).not.toHaveBeenCalled();
    expect(await testDb.slideDeck.count({ where: { orgId: org.id } })).toBe(0);
  });

  it("returns 503 not configured without an AI key, with no canned deck stored", async () => {
    ai.isAiConfigured.mockReturnValue(false);
    const { org, login } = await makeOrg("nocfg");
    await login("OWNER");
    const res = await post({ topic: "Webhook retries" });
    expect(res.status).toBe(503);
    expect((await res.json()).error).toMatch(/not configured/i);
    expect(ai.callAi).not.toHaveBeenCalled();
    expect(await testDb.slideDeck.count({ where: { orgId: org.id } })).toBe(0);
  });

  it.each([
    ["provider returns nothing", { text: null }],
    ["provider returns prose", { text: "Sorry, I cannot do that." }],
    ["provider returns an empty deck", { text: JSON.stringify({ title: "x", slides: [] }) }],
  ])("returns 502 and stores nothing when %s", async (_l, result) => {
    ai.callAi.mockResolvedValue(result);
    const { org, login } = await makeOrg("fail");
    await login("OWNER");
    const res = await post({ topic: "Webhook retries" });
    expect(res.status).toBe(502);
    expect((await res.json()).error).not.toMatch(/Architectural Blueprint/);
    expect(await testDb.slideDeck.count({ where: { orgId: org.id } })).toBe(0);
  });

  it("returns 502 when the provider call throws", async () => {
    ai.callAi.mockRejectedValue(new Error("boom"));
    const { login } = await makeOrg("throw");
    await login("OWNER");
    expect((await post({ topic: "Webhook retries" })).status).toBe(502);
  });

  it("rate-limits generations per user", async () => {
    const { login } = await makeOrg("rl");
    await login("OWNER");
    for (let i = 0; i < 20; i++) expect((await post({ topic: "Webhook retries" })).status).toBe(200);
    const res = await post({ topic: "Webhook retries" });
    expect(res.status).toBe(429);
    expect(ai.callAi).toHaveBeenCalledTimes(20);
  });
});

describe("GET /api/slides", () => {
  it("lists only decks of the caller's org", async () => {
    const a = await makeOrg("la");
    const b = await makeOrg("lb");
    const ub = await b.login("MANAGER");
    await b.deck(ub.id, "B deck");
    const ua = await a.login("MANAGER");
    await a.deck(ua.id, "A deck");
    const res = await GET();
    expect(res.status).toBe(200);
    expect((await res.json()).decks.map((d: { title: string }) => d.title)).toEqual(["A deck"]);
  });

  it("returns 401 unauthenticated and 403 for a candidate", async () => {
    expect((await GET()).status).toBe(401);
    const { login } = await makeOrg("lc");
    await login("CANDIDATE");
    expect((await GET()).status).toBe(403);
  });
});
