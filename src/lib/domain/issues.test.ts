import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "../../../tests/setup";
import { encrypt } from "@/lib/crypto";
import { createIssueForTask } from "./issues";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
const fetchMock = vi.fn();

async function makeOrg(tag: string, source = "github", withToken = true) {
  const org = await testDb.organisation.create({
    data: {
      name: `Org ${tag}`,
      slug: `iss-${run}-${tag}`,
      // GitHub is connected through the org's stored token (GitHub App/PAT), not process.env.
      githubTokenEnc: withToken ? encrypt("ghp_test_token") : null,
    },
  });
  orgIds.push(org.id);
  const project = await testDb.project.create({ data: { orgId: org.id, name: `proj-${tag}` } });
  const repo = await testDb.repository.create({ data: { orgId: org.id, projectId: project.id, name: `repo-${tag}`, source, location: `acme/${tag}` } });
  // a task whose number is high, to prove nothing derives numbers from existing rows
  return { org, repo };
}

beforeEach(() => {
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("createIssueForTask", () => {
  it("returns the real number and url from GitHub on success", async () => {
    const { org, repo } = await makeOrg("ok");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ number: 42, html_url: "https://github.com/acme/ok/issues/42" }), { status: 201 }));
    const r = await createIssueForTask(org.id, repo.id, "Title", "Body");
    expect(r).toEqual({ ok: true, number: 42, url: "https://github.com/acme/ok/issues/42" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.github.com/repos/acme/ok/issues");
  });

  it("does not invent a number when GitHub answers with an error", async () => {
    const { org, repo } = await makeOrg("err");
    await testDb.task.create({ data: { orgId: org.id, title: "existing", deadlineDay: 3, difficulty: "EASY", estHours: 1, acceptance: "[]", issueNumber: 7, issueUrl: "https://github.com/acme/err/issues/7" } });
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    const r = await createIssueForTask(org.id, repo.id, "Title", "Body");
    expect(r.ok).toBe(false);
    expect(JSON.stringify(r)).not.toMatch(/\b(8|101)\b/);
    expect(!r.ok && r.reason).toBe("github_error");
  });

  it("does not invent a number when the request throws or the payload is malformed", async () => {
    const { org, repo } = await makeOrg("net");
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    const a = await createIssueForTask(org.id, repo.id, "T", "B");
    expect(a).toMatchObject({ ok: false, reason: "github_error" });
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ number: "12" }), { status: 201 }));
    const b = await createIssueForTask(org.id, repo.id, "T", "B");
    expect(b).toMatchObject({ ok: false, reason: "github_error" });
  });

  it("reports GitHub not connected when no token exists, without calling GitHub", async () => {
    const { org, repo } = await makeOrg("nt", "github", false);
    const r = await createIssueForTask(org.id, repo.id, "T", "B");
    expect(r).toMatchObject({ ok: false, reason: "not_connected" });
    expect(!r.ok && r.error).toMatch(/not connected/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails without a repository, for non-GitHub repositories and for another org's repository", async () => {
    const a = await makeOrg("a");
    const local = await makeOrg("loc", "local");
    const b = await makeOrg("b");
    expect(await createIssueForTask(a.org.id, null, "T", "B")).toMatchObject({ ok: false, reason: "no_repository" });
    expect(await createIssueForTask(local.org.id, local.repo.id, "T", "B")).toMatchObject({ ok: false, reason: "not_github_repo" });
    expect(await createIssueForTask(a.org.id, b.repo.id, "T", "B")).toMatchObject({ ok: false, reason: "no_repository" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
