import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { randomBytes } from "crypto";
import type { OrgKind } from "@prisma/client";
import { runInTransaction, type TestTransactionClient } from "tests/setup";
import { encrypt } from "@/lib/crypto";
import { getOrCreateSystemOrg } from "@/lib/domain/oss";
import {
  codespacesUrl, githubDevUrl, hasDevcontainer, linkContributionPr, listStarterIssues, markSandboxOpened,
  refreshContributionStatuses, startContribution, type ContributionUser,
} from "@/lib/domain/contributions";

type Tx = TestTransactionClient;
const tag = () => randomBytes(5).toString("hex");

// GitHub HTTP is the only thing mocked: routes are matched on the request path, everything else is real.
type Route = (path: string, init?: RequestInit) => { status: number; body?: unknown } | undefined;
let routes: Route[] = [];
const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
  const url = new URL(String(input));
  for (const r of routes) {
    const hit = r(url.pathname + url.search, init);
    if (hit) return new Response(hit.body === undefined ? null : JSON.stringify(hit.body), { status: hit.status });
  }
  return new Response(JSON.stringify({ message: "Not Found" }), { status: 404 });
});
const on = (prefix: string, status: number, body?: unknown): Route => (p) => (p.startsWith(prefix) ? { status, body } : undefined);

beforeEach(() => {
  vi.stubEnv("OSS_MODE_ENABLED", "true");
  vi.stubEnv("ENCRYPTION_KEY", "c3".repeat(32));
  vi.stubGlobal("fetch", fetchMock);
  routes = [];
  fetchMock.mockClear();
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

async function mkUser(tx: Tx, login = "ada"): Promise<ContributionUser> {
  const org = await tx.organisation.create({ data: { name: "p", slug: `_personal-${tag()}`, kind: "PERSONAL" } });
  return tx.user.create({
    data: { orgId: org.id, name: login, email: `c-${tag()}@example.com`, role: "OWNER", githubUsername: login, githubTokenEnc: encrypt(`gho_${login}`) },
    select: { id: true, status: true, githubUsername: true, githubTokenEnc: true },
  });
}
async function mkRepo(tx: Tx, kind: OrgKind = "SYSTEM", location = "Acme/Widget") {
  const orgId = kind === "SYSTEM" ? (await getOrCreateSystemOrg(tx)).id : (await tx.organisation.create({ data: { name: "t", slug: `team-${tag()}` } })).id;
  const project = await tx.project.create({ data: { orgId, name: "P" } });
  return tx.repository.create({
    data: { orgId, projectId: project.id, name: "w", source: "github", location: `${location}-${tag()}`, visibility: kind === "SYSTEM" ? "PUBLIC_SHARED" : "PRIVATE" },
  });
}
const issue = (number: number, extra: Record<string, unknown> = {}) => ({ number, title: `Issue ${number}`, state: "open", updated_at: `2026-11-${10 + (number % 10)}T00:00:00Z`, labels: [{ name: "good first issue" }], ...extra });

describe("listStarterIssues", () => {
  it("merges both labels with the user's token, drops PRs and closed issues, de-duplicates and caps at 30", async () => {
    await runInTransaction(async (tx) => {
      const [user, repo] = [await mkUser(tx), await mkRepo(tx)];
      const many = Array.from({ length: 40 }, (_, i) => issue(100 + i));
      const newest = issue(1, { updated_at: "2026-11-30T00:00:00Z" });
      routes = [
        (p) => (p.includes("labels=good+first+issue") ? { status: 200, body: [newest, issue(2, { pull_request: {} }), issue(3, { state: "closed" })] } : undefined),
        (p) => (p.includes("labels=help+wanted") ? { status: 200, body: [newest, ...many] } : undefined),
      ];
      const list = await listStarterIssues(tx, user, repo.id);
      expect(list).toHaveLength(30);
      expect(list.filter((i) => i.number === 1)).toHaveLength(1);
      expect(list.some((i) => i.number === 2 || i.number === 3)).toBe(false);
      expect(list[0].url).toBe(`https://github.com/${repo.location}/issues/${list[0].number}`);
      expect(fetchMock).toHaveBeenCalledTimes(2);
      const headers = fetchMock.mock.calls[0][1]?.headers as Record<string, string>;
      expect(headers.Authorization).toBe("Bearer gho_ada");
    });
  });

  it("asks the user to connect GitHub when there is no token", async () => {
    await runInTransaction(async (tx) => {
      const [user, repo] = [await mkUser(tx), await mkRepo(tx)];
      await expect(listStarterIssues(tx, { ...user, githubTokenEnc: null }, repo.id)).rejects.toMatchObject({ code: "github_not_connected" });
      expect(fetchMock).not.toHaveBeenCalled();
    });
  });
});

describe("startContribution", () => {
  it("persists an EXPLORING contribution and is idempotent", async () => {
    await runInTransaction(async (tx) => {
      const [user, repo] = [await mkUser(tx), await mkRepo(tx)];
      routes = [on(`/repos/${repo.location}/issues/7`, 200, issue(7))];
      const a = await startContribution(tx, user, repo.id, "7");
      const b = await startContribution(tx, user, repo.id, 7);
      expect(b.id).toBe(a.id);
      const rows = await tx.contribution.findMany({ where: { userId: user.id } });
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ repoId: repo.id, issueNumber: 7, issueTitle: "Issue 7", status: "EXPLORING", prUrl: null });
    });
  });

  it("refuses closed issues, pull requests, unknown issues and invalid numbers without writing", async () => {
    await runInTransaction(async (tx) => {
      const [user, repo] = [await mkUser(tx), await mkRepo(tx)];
      routes = [on(`/repos/${repo.location}/issues/8`, 200, issue(8, { state: "closed" })), on(`/repos/${repo.location}/issues/9`, 200, issue(9, { pull_request: {} }))];
      await expect(startContribution(tx, user, repo.id, 8)).rejects.toThrow(/closed/);
      await expect(startContribution(tx, user, repo.id, 9)).rejects.toThrow(/pull request/);
      await expect(startContribution(tx, user, repo.id, 10)).rejects.toMatchObject({ code: "not_found" });
      await expect(startContribution(tx, user, repo.id, "-1")).rejects.toMatchObject({ code: "invalid" });
      expect(await tx.contribution.count({ where: { userId: user.id } })).toBe(0);
    });
  });

  it("denies when the flag is off, the user is signed out, or the repo is a TEAM private repo", async () => {
    await runInTransaction(async (tx) => {
      const [user, pub, team] = [await mkUser(tx), await mkRepo(tx), await mkRepo(tx, "TEAM")];
      routes = [on("/repos/", 200, issue(7))];
      await expect(startContribution(tx, null, pub.id, 7)).rejects.toMatchObject({ code: "not_found" });
      await expect(startContribution(tx, user, team.id, 7)).rejects.toMatchObject({ code: "not_found" });
      await expect(listStarterIssues(tx, user, team.id)).rejects.toMatchObject({ code: "not_found" });
      vi.stubEnv("OSS_MODE_ENABLED", "false");
      await expect(startContribution(tx, user, pub.id, 7)).rejects.toMatchObject({ code: "not_found" });
      await expect(listStarterIssues(tx, user, pub.id)).rejects.toMatchObject({ code: "not_found" });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(await tx.contribution.count({ where: { userId: user.id } })).toBe(0);
    });
  });
});

describe("markSandboxOpened and linkContributionPr", () => {
  it("moves EXPLORING to SANDBOX_OPENED for the owner only", async () => {
    await runInTransaction(async (tx) => {
      const [user, other, repo] = [await mkUser(tx), await mkUser(tx, "eve"), await mkRepo(tx)];
      const c = await tx.contribution.create({ data: { userId: user.id, repoId: repo.id, issueNumber: 1, issueTitle: "t" } });
      await expect(markSandboxOpened(tx, other, c.id)).rejects.toMatchObject({ code: "not_found" });
      await expect(markSandboxOpened(tx, null, c.id)).rejects.toMatchObject({ code: "not_found" });
      expect((await markSandboxOpened(tx, user, c.id)).status).toBe("SANDBOX_OPENED");
      expect((await tx.contribution.findUniqueOrThrow({ where: { id: c.id } })).status).toBe("SANDBOX_OPENED");
    });
  });

  it("links the user's own PR on the same repo (case-insensitive) and stores the canonical URL", async () => {
    await runInTransaction(async (tx) => {
      const [user, repo] = [await mkUser(tx), await mkRepo(tx)];
      const c = await tx.contribution.create({ data: { userId: user.id, repoId: repo.id, issueNumber: 1, issueTitle: "t" } });
      routes = [on(`/repos/${repo.location}/pulls/42`, 200, { state: "open", merged_at: null, user: { login: "Ada" } })];
      const linked = await linkContributionPr(tx, user, c.id, `https://github.com/${repo.location.toLowerCase()}/pull/42/files`);
      expect(linked).toMatchObject({ status: "PR_OPENED", prNumber: 42, prUrl: `https://github.com/${repo.location}/pull/42` });
      expect((await tx.contribution.findUniqueOrThrow({ where: { id: c.id } })).prNumber).toBe(42);
    });
  });

  it("refuses a PR on a foreign repo, someone else's PR and malformed URLs", async () => {
    await runInTransaction(async (tx) => {
      const [user, repo] = [await mkUser(tx), await mkRepo(tx)];
      const c = await tx.contribution.create({ data: { userId: user.id, repoId: repo.id, issueNumber: 1, issueTitle: "t" } });
      routes = [on(`/repos/${repo.location}/pulls/5`, 200, { state: "open", merged_at: null, user: { login: "mallory" } })];
      await expect(linkContributionPr(tx, user, c.id, "https://github.com/evil/fork/pull/1")).rejects.toThrow(/not on/);
      await expect(linkContributionPr(tx, user, c.id, `https://github.com/${repo.location}/pull/5`)).rejects.toThrow(/you opened/);
      await expect(linkContributionPr(tx, user, c.id, "javascript:alert(1)")).rejects.toMatchObject({ code: "invalid" });
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect((await tx.contribution.findUniqueOrThrow({ where: { id: c.id } })).prUrl).toBeNull();
    });
  });
});

describe("refreshContributionStatuses", () => {
  it("moves PR_OPENED to MERGED or CLOSED with each user's token and touches unchanged rows", async () => {
    await runInTransaction(async (tx) => {
      const [user, repo] = [await mkUser(tx), await mkRepo(tx)];
      const old = new Date(Date.now() - 3600_000);
      const mk = (n: number) => tx.contribution.create({ data: { userId: user.id, repoId: repo.id, issueNumber: n, issueTitle: "t", status: "PR_OPENED", prNumber: n, prUrl: "x", updatedAt: old } });
      const [merged, closed, open] = [await mk(1), await mk(2), await mk(3)];
      routes = [
        on(`/repos/${repo.location}/pulls/1`, 200, { state: "closed", merged_at: "2026-12-01T00:00:00Z", user: { login: "ada" } }),
        on(`/repos/${repo.location}/pulls/2`, 200, { state: "closed", merged_at: null, user: { login: "ada" } }),
        on(`/repos/${repo.location}/pulls/3`, 200, { state: "open", merged_at: null, user: { login: "ada" } }),
      ];
      const res = await refreshContributionStatuses(tx, { staleBefore: new Date(Date.now() - 60_000), batchSize: 100 });
      expect(res.changed).toBeGreaterThanOrEqual(2);
      const read = async (id: string) => tx.contribution.findUniqueOrThrow({ where: { id } });
      expect((await read(merged.id)).status).toBe("MERGED");
      expect((await read(closed.id)).status).toBe("CLOSED");
      const stillOpen = await read(open.id);
      expect(stillOpen.status).toBe("PR_OPENED");
      expect(stillOpen.updatedAt.getTime()).toBeGreaterThan(old.getTime());
      // Second pass with the same staleBefore does not revisit any of these rows.
      fetchMock.mockClear();
      await refreshContributionStatuses(tx, { staleBefore: new Date(Date.now() - 60_000), batchSize: 100 });
      expect(fetchMock.mock.calls.some(([u]) => String(u).includes(repo.location))).toBe(false);
    });
  });

  it("skips contributions on team repos (even ones marked PUBLIC_SHARED) and does nothing with the flag off", async () => {
    await runInTransaction(async (tx) => {
      const user = await mkUser(tx);
      const team = await mkRepo(tx, "TEAM");
      const lying = await mkRepo(tx, "TEAM", "Acme/Lying");
      await tx.repository.update({ where: { id: lying.id }, data: { visibility: "PUBLIC_SHARED" } });
      const shared = await mkRepo(tx);
      const old = new Date(Date.now() - 3600_000);
      const mk = (repoId: string) => tx.contribution.create({ data: { userId: user.id, repoId, issueNumber: 1, issueTitle: "t", status: "PR_OPENED", prNumber: 1, prUrl: "x", updatedAt: old } });
      const [onTeam, onLying, onShared] = [await mk(team.id), await mk(lying.id), await mk(shared.id)];
      const merged = { state: "closed", merged_at: "2026-12-01T00:00:00Z", user: { login: "ada" } };
      routes = [on(`/repos/${team.location}/pulls/1`, 200, merged), on(`/repos/${lying.location}/pulls/1`, 200, merged), on(`/repos/${shared.location}/pulls/1`, 200, merged)];

      vi.stubEnv("OSS_MODE_ENABLED", "false");
      expect(await refreshContributionStatuses(tx, { staleBefore: new Date(), batchSize: 100 })).toEqual({ checked: 0, changed: 0, failed: 0, hasMore: false });
      expect(fetchMock).not.toHaveBeenCalled();

      vi.stubEnv("OSS_MODE_ENABLED", "true");
      await refreshContributionStatuses(tx, { staleBefore: new Date(Date.now() - 60_000), batchSize: 100 });
      const urls = fetchMock.mock.calls.map(([u]) => String(u));
      expect(urls.some((u) => u.includes(team.location) || u.includes(lying.location))).toBe(false);
      expect(urls.some((u) => u.includes(shared.location))).toBe(true);
      const read = async (id: string) => tx.contribution.findUniqueOrThrow({ where: { id } });
      expect(await read(onTeam.id)).toMatchObject({ status: "PR_OPENED", updatedAt: old });
      expect(await read(onLying.id)).toMatchObject({ status: "PR_OPENED", updatedAt: old });
      expect((await read(onShared.id)).status).toBe("MERGED");
      // Every GitHub call carries an abort signal (10 s timeout).
      expect(fetchMock.mock.calls.every(([, init]) => init?.signal instanceof AbortSignal)).toBe(true);
    });
  });
});

describe("handoff links", () => {
  it("builds Codespaces and github.dev URLs and rejects unsafe names", () => {
    expect(codespacesUrl("acme", "widget")).toBe("https://codespaces.new/acme/widget");
    expect(githubDevUrl("acme", "widget.js")).toBe("https://github.dev/acme/widget.js");
    expect(() => codespacesUrl("..", "x")).toThrow();
    expect(() => githubDevUrl("a/b", "x")).toThrow();
  });

  it("reports whether .devcontainer/devcontainer.json exists, and unknown without a token", async () => {
    await runInTransaction(async (tx) => {
      const user = await mkUser(tx);
      routes = [on("/repos/acme/yes/contents/.devcontainer/devcontainer.json", 200, { name: "devcontainer.json" })];
      expect(await hasDevcontainer("acme", "yes", user)).toBe(true);
      expect(await hasDevcontainer("acme", "no", user)).toBe(false);
      expect(await hasDevcontainer("acme", "yes", { ...user, githubTokenEnc: null })).toBeNull();
    });
  });
});
