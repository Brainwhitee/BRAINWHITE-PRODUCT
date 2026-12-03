import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { encrypt } from "@/lib/crypto";
import { assignIssue, createIssueForTask } from "./issues";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
const fetchMock = vi.fn();

async function setup(tag: string, location = `acme/${tag}`, source = "github", withToken = true) {
  const org = await testDb.organisation.create({
    data: {
      name: `Org ${tag}`,
      slug: `iss-${run}-${tag}`,
      githubTokenEnc: withToken ? encrypt("org-pat") : null,
    },
  });
  orgIds.push(org.id);
  const project = await testDb.project.create({ data: { orgId: org.id, name: `proj-${tag}` } });
  const repo = await testDb.repository.create({
    data: { orgId: org.id, projectId: project.id, source, location, branch: "main", name: `repo-${tag}` },
  });
  return { org, repo };
}

beforeEach(() => {
  vi.stubEnv("ENCRYPTION_KEY", "a".repeat(64));
  // createIssueForTask must use the org credential, never this server-level token.
  vi.stubEnv("GITHUB_TOKEN", "ghp_server_token_must_not_be_used");
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(new Response(null, { status: 201 }));
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(async () => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

describe("createIssueForTask", () => {
  it("creates the issue on the validated repo path and returns GitHub's real number", async () => {
    const { org, repo } = await setup("ok", "octo/hello");
    fetchMock.mockResolvedValue(new Response(JSON.stringify({ number: 7, html_url: "https://github.com/octo/hello/issues/7" }), { status: 201 }));
    const res = await createIssueForTask(org.id, repo.id, "t", "b");
    expect(res).toEqual({ ok: true, number: 7, url: "https://github.com/octo/hello/issues/7" });
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.github.com/repos/octo/hello/issues");
    expect(fetchMock.mock.calls[0][1]?.headers).toMatchObject({ Authorization: "Bearer org-pat" });
  });

  it.each(["../../orgs/victim/issues#", "octo/../user", "octo/hello/../../x", "..//x", "octo/hello?x=1"])(
    "never calls GitHub for a stored location like %s",
    async (location) => {
      const { org, repo } = await setup(`bad${location.length}${location.charCodeAt(0)}`, location);
      const res = await createIssueForTask(org.id, repo.id, "t", "b");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(res).toMatchObject({ ok: false, reason: "not_github_repo" });
    }
  );

  it("does not use another org's repository (cross-org) and never calls GitHub", async () => {
    const a = await setup("xa", "octo/hello");
    const b = await setup("xb", "octo/other");
    const res = await createIssueForTask(b.org.id, a.repo.id, "t", "b");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res).toMatchObject({ ok: false, reason: "no_repository" });
  });

  it("does not invent a number when GitHub answers with an error", async () => {
    const { org, repo } = await setup("err");
    await testDb.task.create({ data: { orgId: org.id, title: "existing", deadlineDay: 3, difficulty: "EASY", estHours: 1, acceptance: "[]", issueNumber: 7, issueUrl: "https://github.com/acme/err/issues/7" } });
    fetchMock.mockResolvedValue(new Response("boom", { status: 500 }));
    const res = await createIssueForTask(org.id, repo.id, "Title", "Body");
    expect(res).toMatchObject({ ok: false, reason: "github_error" });
    expect(JSON.stringify(res)).not.toMatch(/\b(8|101)\b/);
  });

  it("does not invent a number when the request throws or the payload is malformed", async () => {
    const { org, repo } = await setup("net");
    fetchMock.mockRejectedValueOnce(new Error("network down"));
    const a = await createIssueForTask(org.id, repo.id, "T", "B");
    expect(a).toMatchObject({ ok: false, reason: "github_error" });
    fetchMock.mockResolvedValueOnce(new Response(JSON.stringify({ number: "12" }), { status: 201 }));
    const b = await createIssueForTask(org.id, repo.id, "T", "B");
    expect(b).toMatchObject({ ok: false, reason: "github_error" });
  });

  it("reports GitHub not connected when the org has no credentials, even with a server token set", async () => {
    const { org, repo } = await setup("nt", "acme/nt", "github", false);
    const res = await createIssueForTask(org.id, repo.id, "T", "B");
    expect(res).toMatchObject({ ok: false, reason: "not_connected" });
    expect(!res.ok && res.error).toMatch(/not connected/i);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("fails without a repository, for non-GitHub repositories and for another org's repository", async () => {
    const a = await setup("a");
    const local = await setup("loc", "/tmp/local", "local");
    const b = await setup("b");
    expect(await createIssueForTask(a.org.id, null, "T", "B")).toMatchObject({ ok: false, reason: "no_repository" });
    expect(await createIssueForTask(local.org.id, local.repo.id, "T", "B")).toMatchObject({ ok: false, reason: "not_github_repo" });
    expect(await createIssueForTask(a.org.id, b.repo.id, "T", "B")).toMatchObject({ ok: false, reason: "no_repository" });
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe("assignIssue", () => {
  it("assigns on the validated path", async () => {
    const { org } = await setup("as", "octo/hello");
    await assignIssue(org.id, "octo/hello", 7, "alice");
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.github.com/repos/octo/hello/issues/7/assignees");
  });

  it.each(["../../x", "octo/..", "a/b/c", "octo/hello?x"])("skips invalid location %s", async (loc) => {
    const { org } = await setup(`as${loc.length}${loc.charCodeAt(0)}`, "octo/hello");
    await assignIssue(org.id, loc, 7, "alice");
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("skips a non-integer issue number", async () => {
    const { org } = await setup("asn", "octo/hello");
    await assignIssue(org.id, "octo/hello", 7.5, "alice");
    await assignIssue(org.id, "octo/hello", -1, "alice");
    expect(fetchMock).not.toHaveBeenCalled();
  });
});