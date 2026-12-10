import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createHmac } from "crypto";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { encrypt } from "@/lib/crypto";
import { POST } from "./route";

const APP_SECRET = "app-secret-for-tests";
const stamp = () => `${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
const createdOrgs: string[] = [];

// Two orgs register the SAME GitHub repo name. Each has a linked candidate whose pushes would be recorded.
async function makeOrg(tag: string, location: string, data: { githubInstallationId?: string; webhookSecret?: string } = {}) {
  const s = stamp();
  const org = await testDb.organisation.create({
    data: {
      name: `Org ${tag}`, slug: `whk-${tag}-${s}`,
      githubInstallationId: data.githubInstallationId ?? null,
      githubWebhookSecretEnc: data.webhookSecret ? encrypt(data.webhookSecret) : null,
    },
  });
  createdOrgs.push(org.id);
  await testDb.user.create({ data: { orgId: org.id, name: "dev", email: `${tag}-${s}@example.com`, role: "CANDIDATE", githubUsername: "pusher-dev" } });
  const project = await testDb.project.create({ data: { orgId: org.id, name: `P ${tag}` } });
  await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "api", source: "github", location, branch: "main" } });
  return org;
}

function deliver(body: object, opts: { secret?: string; event?: string } = {}) {
  const raw = JSON.stringify(body);
  const headers: Record<string, string> = { "x-github-event": opts.event ?? "push", "content-type": "application/json" };
  if (opts.secret) headers["x-hub-signature-256"] = "sha256=" + createHmac("sha256", opts.secret).update(raw).digest("hex");
  return POST(new NextRequest("http://localhost:3000/api/github/webhook", { method: "POST", body: raw, headers }));
}

const push = (location: string, installationId?: number) => ({
  ref: "refs/heads/main",
  repository: { full_name: location },
  pusher: { name: "pusher-dev" },
  commits: [{ message: "secret internal commit message" }],
  ...(installationId != null ? { installation: { id: installationId } } : {}),
});

const pushEvents = (orgId: string) => testDb.githubEvent.count({ where: { orgId, type: "push" } });

beforeEach(() => {
  vi.stubEnv("GITHUB_WEBHOOK_SECRET", APP_SECRET);
  vi.stubEnv("ENCRYPTION_KEY", "c3".repeat(32));
  vi.stubEnv("AUTO_SYNC_ON_PUSH", "false");
});

afterEach(async () => {
  vi.unstubAllEnvs();
  if (createdOrgs.length) {
    const where = { orgId: { in: createdOrgs } };
    await testDb.githubEvent.deleteMany({ where });
    await testDb.repository.deleteMany({ where });
    await testDb.project.deleteMany({ where });
    await testDb.user.deleteMany({ where });
    await testDb.organisation.deleteMany({ where: { id: { in: createdOrgs } } });
    createdOrgs.length = 0;
  }
});

describe("POST /api/github/webhook tenant binding", () => {
  it("App delivery reaches only the org bound to that installation", async () => {
    const location = `acme/api-${stamp()}`;
    const a = await makeOrg("a", location, { githubInstallationId: "9001" });
    const b = await makeOrg("b", location); // B registered A's repo name without any proof of access

    const res = await deliver(push(location, 9001), { secret: APP_SECRET });
    expect(res.status).toBe(200);
    expect((await res.json()).results).toEqual(["ok: push"]);
    expect(await pushEvents(a.id)).toBe(1);
    expect(await pushEvents(b.id)).toBe(0);
  });

  it("App delivery for an unknown installation reaches no org", async () => {
    const location = `acme/api-${stamp()}`;
    const a = await makeOrg("a", location, { githubInstallationId: "9001" });
    const b = await makeOrg("b", location);

    const res = await deliver(push(location, 4242), { secret: APP_SECRET });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, results: [], note: "no org bound to this delivery" });
    expect(await pushEvents(a.id)).toBe(0);
    expect(await pushEvents(b.id)).toBe(0);
  });

  it("App-secret delivery without an installation reaches no org (no tenant proof)", async () => {
    const location = `acme/api-${stamp()}`;
    const a = await makeOrg("a", location);
    const b = await makeOrg("b", location);

    const res = await deliver(push(location), { secret: APP_SECRET });
    expect(res.status).toBe(200);
    expect((await res.json()).results).toEqual([]);
    expect(await pushEvents(a.id)).toBe(0);
    expect(await pushEvents(b.id)).toBe(0);
  });

  it("per-org webhook delivery reaches only the org whose secret signed it", async () => {
    const location = `acme/api-${stamp()}`;
    const a = await makeOrg("a", location, { webhookSecret: "org-a-secret" });
    const b = await makeOrg("b", location, { webhookSecret: "org-b-secret" });

    const res = await deliver(push(location), { secret: "org-b-secret" });
    expect(res.status).toBe(200);
    expect(await pushEvents(b.id)).toBe(1);
    expect(await pushEvents(a.id)).toBe(0);
  });

  it("an installation id in a payload signed only with an org secret does not bind to the installation's org", async () => {
    const location = `acme/api-${stamp()}`;
    const a = await makeOrg("a", location, { githubInstallationId: "9001" });
    const b = await makeOrg("b", location, { webhookSecret: "org-b-secret" });

    const res = await deliver(push(location, 9001), { secret: "org-b-secret" });
    expect(res.status).toBe(200);
    expect(await pushEvents(b.id)).toBe(1);
    expect(await pushEvents(a.id)).toBe(0);
  });

  it("rejects a delivery no secret verifies and records nothing", async () => {
    const location = `acme/api-${stamp()}`;
    const a = await makeOrg("a", location, { githubInstallationId: "9001", webhookSecret: "org-a-secret" });

    expect((await deliver(push(location, 9001), { secret: "attacker-secret" })).status).toBe(401);
    expect((await deliver(push(location, 9001))).status).toBe(401);
    expect(await pushEvents(a.id)).toBe(0);
  });

  it("fails closed in production when the app secret is not configured", async () => {
    vi.stubEnv("GITHUB_WEBHOOK_SECRET", "");
    vi.stubEnv("NODE_ENV", "production");
    const location = `acme/api-${stamp()}`;
    const a = await makeOrg("a", location, { githubInstallationId: "9001" });

    expect((await deliver(push(location, 9001))).status).toBe(503);
    expect(await pushEvents(a.id)).toBe(0);
  });
});
