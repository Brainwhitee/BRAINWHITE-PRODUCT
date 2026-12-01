import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { encrypt } from "@/lib/crypto";
import { assignIssue, createIssueForTask } from "./issues";

const run = Math.random().toString(36).slice(2, 10);
const orgIds: string[] = [];
const fetchMock = vi.fn();

beforeAll(() => {
  process.env.ENCRYPTION_KEY ??= "a".repeat(64);
});
beforeEach(() => {
  fetchMock.mockReset();
  fetchMock.mockResolvedValue(Response.json({ number: 7, html_url: "https://github.com/octo/hello/issues/7" }));
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(async () => {
  vi.unstubAllGlobals();
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds.splice(0) } } });
});

async function setup(tag: string, location: string) {
  const org = await testDb.organisation.create({
    data: { name: `Org ${tag}`, slug: `iss-${run}-${tag}`, githubTokenEnc: encrypt("org-pat") },
  });
  orgIds.push(org.id);
  const project = await testDb.project.create({ data: { orgId: org.id, name: "P" } });
  const repo = await testDb.repository.create({
    data: { orgId: org.id, projectId: project.id, source: "github", location, branch: "main", name: "r" },
  });
  return { org, repo };
}

describe("createIssueForTask", () => {
  it("creates the issue on the validated repo path and returns the real number", async () => {
    const { org, repo } = await setup("ok", "octo/hello");
    const res = await createIssueForTask(org.id, repo.id, "t", "b");
    expect(res).toEqual({ number: 7, url: "https://github.com/octo/hello/issues/7", real: true });
    expect(fetchMock.mock.calls[0][0]).toBe("https://api.github.com/repos/octo/hello/issues");
  });

  it.each(["../../orgs/victim/issues#", "octo/../user", "octo/hello/../../x", "..//x", "octo/hello?x=1"])(
    "never calls GitHub for a stored location like %s",
    async (location) => {
      const { org, repo } = await setup(`bad${Math.abs(location.length)}${location.length * 7}`, location);
      const res = await createIssueForTask(org.id, repo.id, "t", "b");
      expect(fetchMock).not.toHaveBeenCalled();
      expect(res.real).toBe(false);
    }
  );

  it("does not use another org's repository (cross-org) and never calls GitHub", async () => {
    const a = await setup("xa", "octo/hello");
    const b = await setup("xb", "octo/other");
    const res = await createIssueForTask(b.org.id, a.repo.id, "t", "b");
    expect(fetchMock).not.toHaveBeenCalled();
    expect(res.real).toBe(false);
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