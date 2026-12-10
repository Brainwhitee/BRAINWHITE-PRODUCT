import { describe, it, expect, beforeAll, afterAll, afterEach, vi } from "vitest";
import { createHmac, randomUUID } from "crypto";
import { NextRequest } from "next/server";
import { testDb } from "../../../../../tests/setup";
import { POST } from "./route";

// Real route handler + real test database. No mocks: push events for a linked candidate record a GithubEvent,
// move the task to IN_PROGRESS and create a notification, so a re-processed delivery would be visible in the DB.
const SECRET = "test-webhook-secret";
const run = Math.random().toString(36).slice(2, 10);
const location = `dedupe/${run}`;
const login = `cand-${run}`;
// App deliveries only reach orgs bound to the payload's installation (tenant binding), so every org made here is bound to it.
const installationId = 700000000 + Math.floor(Math.random() * 1e8);
const orgIds: string[] = [];
const deliveryIds: string[] = [];
let prevSecret: string | undefined;
let prevAutoSync: string | undefined;

beforeAll(() => {
  prevSecret = process.env.GITHUB_WEBHOOK_SECRET;
  prevAutoSync = process.env.AUTO_SYNC_ON_PUSH;
  process.env.GITHUB_WEBHOOK_SECRET = SECRET;
  delete process.env.AUTO_SYNC_ON_PUSH;
});

afterAll(() => {
  if (prevSecret === undefined) delete process.env.GITHUB_WEBHOOK_SECRET; else process.env.GITHUB_WEBHOOK_SECRET = prevSecret;
  if (prevAutoSync !== undefined) process.env.AUTO_SYNC_ON_PUSH = prevAutoSync;
});

afterEach(async () => {
  vi.restoreAllMocks();
  const ids = deliveryIds.splice(0);
  if (ids.length) await testDb.$executeRaw`DELETE FROM "WebhookDelivery" WHERE "id" = ANY(${ids})`;
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

// An org with a candidate linked to `login`, a GitHub repo at `location` and one NOT_STARTED task.
async function makeOrg(tag: string) {
  const org = await testDb.organisation.create({ data: { name: `Org ${tag}`, slug: `whd-${run}-${tag}`, githubInstallationId: String(installationId) } });
  orgIds.push(org.id);
  const owner = await testDb.user.create({ data: { orgId: org.id, name: "owner", email: `owner-${tag}-${run}@example.test`, role: "OWNER" } });
  const cand = await testDb.user.create({ data: { orgId: org.id, name: "cand", email: `cand-${tag}-${run}@example.test`, role: "CANDIDATE", githubUsername: login } });
  const project = await testDb.project.create({ data: { orgId: org.id, name: "p" } });
  const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: "r", source: "github", location } });
  const path = await testDb.learningPath.create({ data: { orgId: org.id, createdBy: owner.id, title: "Path", status: "PUBLISHED" } });
  const task = await testDb.task.create({ data: { orgId: org.id, pathId: path.id, title: "First task", repoId: repo.id } });
  const assignment = await testDb.assignment.create({ data: { orgId: org.id, userId: cand.id, pathId: path.id, pathVersion: 1, startDate: new Date() } });
  const ta = await testDb.taskAssignment.create({ data: { assignmentId: assignment.id, taskId: task.id, dueAt: new Date(Date.now() + 7 * 864e5) } });
  return { org, cand, ta };
}

const pushBody = () => JSON.stringify({
  ref: "refs/heads/feature", repository: { full_name: location }, installation: { id: installationId }, pusher: { name: login }, commits: [{ id: "c1", message: "start work" }],
});

function send(body: string, opts: { delivery?: string | null; event?: string; signature?: string } = {}) {
  const headers: Record<string, string> = {
    "content-type": "application/json",
    "x-github-event": opts.event ?? "push",
    "x-hub-signature-256": opts.signature ?? "sha256=" + createHmac("sha256", SECRET).update(body).digest("hex"),
  };
  if (opts.delivery) headers["x-github-delivery"] = opts.delivery;
  return POST(new NextRequest("http://localhost/api/github/webhook", { method: "POST", headers, body }));
}

const newDelivery = () => { const id = randomUUID(); deliveryIds.push(id); return id; };
const claimed = async (id: string) =>
  Number((await testDb.$queryRaw<{ n: bigint }[]>`SELECT COUNT(*) AS n FROM "WebhookDelivery" WHERE "id" = ${id}`)[0].n);

describe("POST /api/github/webhook delivery dedupe", () => {
  it("processes the same delivery once, for every org tracking the repo", async () => {
    const a = await makeOrg("a");
    const b = await makeOrg("b");
    const id = newDelivery();
    const body = pushBody();

    const first = await send(body, { delivery: id });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, results: ["ok: push", "ok: push"] });

    const second = await send(body, { delivery: id });
    expect(second.status).toBe(200);
    expect(await second.json()).toEqual({ ok: true, duplicate: true });

    for (const o of [a, b]) {
      expect(await testDb.githubEvent.count({ where: { orgId: o.org.id } })).toBe(1);
      expect(await testDb.notification.count({ where: { userId: o.cand.id } })).toBe(1);
      const ta = await testDb.taskAssignment.findUniqueOrThrow({ where: { id: o.ta.id } });
      expect(ta.status).toBe("IN_PROGRESS");
      expect(JSON.parse(ta.history)).toHaveLength(1);
    }
    expect(await claimed(id)).toBe(1);
  });

  it("processes distinct deliveries separately", async () => {
    const a = await makeOrg("a");
    expect((await send(pushBody(), { delivery: newDelivery() })).status).toBe(200);
    expect((await send(pushBody(), { delivery: newDelivery() })).status).toBe(200);
    expect(await testDb.githubEvent.count({ where: { orgId: a.org.id } })).toBe(2);
  });

  it("processes a delivery without x-github-delivery and logs a warning", async () => {
    const a = await makeOrg("a");
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    const res = await send(pushBody(), { delivery: null });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, results: ["ok: push"] });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("without x-github-delivery"));
    expect(warn.mock.calls.flat().join(" ")).not.toContain(SECRET);
    expect(await testDb.githubEvent.count({ where: { orgId: a.org.id } })).toBe(1);
  });

  it("rejects invalid JSON with a valid signature with 400 and claims nothing", async () => {
    const id = newDelivery();
    const res = await send("{not json", { delivery: id });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: "invalid JSON payload" });
    expect(await claimed(id)).toBe(0);
  });

  it("rejects signed non-object JSON with 400", async () => {
    expect((await send("null", { delivery: newDelivery() })).status).toBe(400);
    expect((await send("[1,2]", { delivery: newDelivery() })).status).toBe(400);
  });

  it("rejects a malformed delivery id with 400", async () => {
    const a = await makeOrg("a");
    const res = await send(pushBody(), { delivery: "x'; DROP TABLE \"User\"; --" });
    expect(res.status).toBe(400);
    expect(await testDb.githubEvent.count({ where: { orgId: a.org.id } })).toBe(0);
  });

  it("keeps returning 401 for an invalid signature without claiming the delivery", async () => {
    const a = await makeOrg("a");
    const id = newDelivery();
    const res = await send(pushBody(), { delivery: id, signature: "sha256=" + "0".repeat(64) });
    expect(res.status).toBe(401);
    expect(await res.json()).toEqual({ error: "bad signature" });
    expect(await claimed(id)).toBe(0);
    expect(await testDb.githubEvent.count({ where: { orgId: a.org.id } })).toBe(0);
  });

  it("does not claim a delivery that tenant binding routes to no org", async () => {
    const a = await makeOrg("a");
    const id = newDelivery();
    const unbound = JSON.stringify({ ...JSON.parse(pushBody()), installation: { id: installationId + 1 } });
    const res = await send(unbound, { delivery: id });
    expect(res.status).toBe(200);
    expect(await res.json()).toMatchObject({ ok: true, results: [], note: "no org bound to this delivery" });
    expect(await claimed(id)).toBe(0);
    expect(await testDb.githubEvent.count({ where: { orgId: a.org.id } })).toBe(0);
  });

  it("releases the claim when processing fails so GitHub's redelivery is processed", async () => {
    await makeOrg("a");
    vi.spyOn(console, "error").mockImplementation(() => {});
    const id = newDelivery();
    // A PR number that is not an integer makes the real PullRequest lookup throw inside processGithubEvent.
    const bad = JSON.stringify({ action: "opened", repository: { full_name: location }, installation: { id: installationId }, pull_request: { number: "x", user: { login }, title: "t" } });
    const res = await send(bad, { delivery: id, event: "pull_request" });
    expect(res.status).toBe(500);
    expect(await res.json()).toEqual({ error: "processing failed" });
    expect(await claimed(id)).toBe(0);
  });
});
