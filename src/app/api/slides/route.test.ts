import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { DELETE, GET as GET_ONE, PATCH } from "./[id]/route";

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

const ctx = (id: string) => ({ params: Promise.resolve({ id }) });
const json = (method: string, body: unknown) =>
  new Request("http://localhost/api/slides/x", { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const goodDeck = {
  title: "Webhooks",
  description: "d",
  slides: [
    { type: "title", title: "Webhooks", content: "Intro", order: 1 },
    { type: "content", title: "Retries", content: "a\nb", order: 2 },
  ],
};


afterEach(async () => {
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

beforeEach(() => {
  sessionToken = undefined;
});

describe("/api/slides/[id]", () => {
  it("returns 401 unauthenticated and 403 for a candidate on every method", async () => {
    const { login, deck } = await makeOrg("auth");
    const owner = await login("OWNER");
    const d = await deck(owner.id);
    sessionToken = undefined;
    expect((await GET_ONE(new Request("http://x"), ctx(d.id))).status).toBe(401);
    expect((await PATCH(json("PATCH", { title: "t" }), ctx(d.id))).status).toBe(401);
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), ctx(d.id))).status).toBe(401);
    await login("CANDIDATE");
    expect((await GET_ONE(new Request("http://x"), ctx(d.id))).status).toBe(403);
    expect((await PATCH(json("PATCH", { title: "t" }), ctx(d.id))).status).toBe(403);
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), ctx(d.id))).status).toBe(403);
    expect(await testDb.slideDeck.findUnique({ where: { id: d.id } })).not.toBeNull();
  });

  it("denies cross-org read, update and delete with 404 and changes nothing", async () => {
    const a = await makeOrg("xa");
    const b = await makeOrg("xb");
    const ua = await a.login("OWNER");
    const d = await a.deck(ua.id, "Secret");
    await b.login("OWNER");
    expect((await GET_ONE(new Request("http://x"), ctx(d.id))).status).toBe(404);
    expect((await PATCH(json("PATCH", { title: "Hacked" }), ctx(d.id))).status).toBe(404);
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), ctx(d.id))).status).toBe(404);
    const row = await testDb.slideDeck.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.title).toBe("Secret");
  });

  it("lets the owner read, update and delete a deck in their org, persisting the change", async () => {
    const { login, deck } = await makeOrg("own");
    const owner = await login("OWNER");
    const d = await deck(owner.id);
    expect((await GET_ONE(new Request("http://x"), ctx(d.id))).status).toBe(200);
    const upd = await PATCH(json("PATCH", { title: "Renamed", slides: goodDeck.slides.map((s, i) => ({ ...s, id: `s${i}` })) }), ctx(d.id));
    expect(upd.status).toBe(200);
    const row = await testDb.slideDeck.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.title).toBe("Renamed");
    expect(JSON.parse(row.slides)).toHaveLength(2);
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), ctx(d.id))).status).toBe(200);
    expect(await testDb.slideDeck.findUnique({ where: { id: d.id } })).toBeNull();
  });

  it("lets a mentor modify only their own decks", async () => {
    const { org, login, deck } = await makeOrg("mentor");
    const owner = await login("OWNER");
    const others = await deck(owner.id, "Owner deck");
    const mentor = await login("MENTOR");
    const mine = await deck(mentor.id, "Mentor deck");
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), ctx(others.id))).status).toBe(404);
    expect((await PATCH(json("PATCH", { title: "x" }), ctx(others.id))).status).toBe(404);
    expect((await PATCH(json("PATCH", { title: "Mine v2" }), ctx(mine.id))).status).toBe(200);
    expect((await DELETE(new Request("http://x", { method: "DELETE" }), ctx(mine.id))).status).toBe(200);
    expect(await testDb.slideDeck.count({ where: { orgId: org.id } })).toBe(1);
  });

  it("rejects invalid PATCH bodies and malformed ids", async () => {
    const { login, deck } = await makeOrg("inv");
    const owner = await login("OWNER");
    const d = await deck(owner.id);
    expect((await PATCH(json("PATCH", {}), ctx(d.id))).status).toBe(400);
    expect((await PATCH(json("PATCH", { title: "" }), ctx(d.id))).status).toBe(400);
    expect((await PATCH(json("PATCH", { slides: [{ id: "a", type: "evil", title: "t", content: "c", order: 1 }] }), ctx(d.id))).status).toBe(400);
    expect((await GET_ONE(new Request("http://x"), ctx("../../etc"))).status).toBe(404);
    const row = await testDb.slideDeck.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.slides).toBe("[]");
  });

  it("stores diagramCode as inert text: no sanitising rewrite, returned as JSON data", async () => {
    const { login, deck } = await makeOrg("xss");
    const owner = await login("OWNER");
    const d = await deck(owner.id);
    const payload = 'graph TD; A["<img src=x onerror=alert(1)>"]-->B; <script>alert(1)</script>';
    const slides = [{ id: "s0", type: "diagram", title: "D", content: "c", order: 0, diagramCode: payload }];
    expect((await PATCH(json("PATCH", { slides }), ctx(d.id))).status).toBe(200);
    const row = await testDb.slideDeck.findUniqueOrThrow({ where: { id: d.id } });
    expect(JSON.parse(row.slides)[0].diagramCode).toBe(payload);
    const res = await GET_ONE(new Request("http://x"), ctx(d.id));
    expect(res.headers.get("content-type")).toMatch(/^application\/json/);
    expect((await res.json()).deck.slides[0].diagramCode).toBe(payload);
  });

  it("rejects an oversized body even when Content-Length is missing, and stores nothing", async () => {
    const { login, deck } = await makeOrg("big");
    const owner = await login("OWNER");
    const d = await deck(owner.id);
    const huge = JSON.stringify({ title: "x".repeat(600 * 1024) });
    const req = new Request("http://x", { method: "PATCH", body: huge });
    expect(req.headers.get("content-length")).toBeNull();
    expect((await PATCH(req, ctx(d.id))).status).toBe(413);
    const row = await testDb.slideDeck.findUniqueOrThrow({ where: { id: d.id } });
    expect(row.title).not.toMatch(/^x{10}/);
  });

  it("rejects a lying or non-numeric Content-Length", async () => {
    const { login, deck } = await makeOrg("cl");
    const owner = await login("OWNER");
    const d = await deck(owner.id);
    const mk = (len: string, body: string) => new Request("http://x", { method: "PATCH", headers: { "content-length": len }, body });
    const huge = JSON.stringify({ title: "x".repeat(600 * 1024) });
    expect((await PATCH(mk("abc", '{"title":"ok"}'), ctx(d.id))).status).toBe(413);
    expect((await PATCH(mk("10", huge), ctx(d.id))).status).toBe(413);
  });

  it("returns 400 for a body that is not JSON", async () => {
    const { login, deck } = await makeOrg("nj");
    const owner = await login("OWNER");
    const d = await deck(owner.id);
    expect((await PATCH(new Request("http://x", { method: "PATCH", body: "{not json" }), ctx(d.id))).status).toBe(400);
  });
});
