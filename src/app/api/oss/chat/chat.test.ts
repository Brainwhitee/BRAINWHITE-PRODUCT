import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { randomBytes } from "crypto";
import { NextRequest } from "next/server";
import { testDb } from "tests/setup";
import { newToken, sha256 } from "@/lib/crypto";
import { getOrCreateSystemOrg } from "@/lib/domain/oss";
import { retrievePublic } from "@/lib/domain/retrieve-public";
import { OSS_CHAT_DAILY_LIMIT } from "@/lib/domain/oss-chat";

let sessionToken: string | undefined;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (n: string) => (n === "pd_session" && sessionToken ? { value: sessionToken } : undefined) }),
}));

import { POST } from "./route";

const tag = () => randomBytes(5).toString("hex");
const letters = () => Array.from(randomBytes(10), (b) => String.fromCharCode(97 + (b % 26))).join("");
const AI_KEYS = ["NVIDIA_API_KEY", "NV_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "GROK_API_KEY", "XAI_API_KEY", "ANTHROPIC_API_KEY"];
const orgs: string[] = [];
const projects: string[] = [];
const users: string[] = [];

async function signIn() {
  const org = await testDb.organisation.create({ data: { name: "p", slug: `_personal-${tag()}`, kind: "PERSONAL" } });
  orgs.push(org.id);
  const user = await testDb.user.create({ data: { orgId: org.id, name: "ada", email: `chat-${tag()}@example.com`, role: "OWNER" } });
  users.push(user.id);
  sessionToken = newToken();
  await testDb.session.create({ data: { userId: user.id, tokenHash: sha256(sessionToken), expiresAt: new Date(Date.now() + 3600_000) } });
  return user;
}

// A repo with one file and one chunk whose text contains `word`. Team repos also get a handout with the word.
async function mkRepo(shared: boolean, word: string) {
  const orgId = shared ? (await getOrCreateSystemOrg(testDb)).id : (await testDb.organisation.create({ data: { name: "t", slug: `team-${tag()}` } })).id;
  if (!shared) orgs.push(orgId);
  const project = await testDb.project.create({ data: { orgId, name: "P" } });
  projects.push(project.id);
  const location = `acme/c-${tag()}`;
  const repo = await testDb.repository.create({
    data: {
      orgId, projectId: project.id, name: location, source: "github", location, visibility: "PUBLIC_SHARED",
      syncStatus: "HEALTHY", lastSyncedSha: shared ? "aaaaaaa1111111" : "bbbbbbb2222222",
    },
  });
  const mod = await testDb.module.create({ data: { repoId: repo.id, name: "lib", path: "lib" } });
  const path = shared ? "lib/shared.ts" : "lib/team-secret.ts";
  const content = `// header\nexport function ${word}() {\n  return "${shared ? "shared body" : "TEAM ONLY body"}";\n}\n`;
  await testDb.file.create({ data: { repoId: repo.id, moduleId: mod.id, path, language: "typescript", contentHash: "h", content, lineCount: 5 } });
  await testDb.chunk.create({
    data: { id: `ch-${tag()}`, moduleId: mod.id, repoId: repo.id, title: `function ${word}`, filePath: path, startLine: 2, endLine: 4, contentHash: "h", sha: shared ? "ccccccc3333333" : null },
  });
  if (!shared) {
    const lp = await testDb.learningPath.create({ data: { orgId, title: "Path", createdBy: "x" } });
    await testDb.handout.create({ data: { orgId, pathId: lp.id, filename: "team-handout.pdf", mime: "application/pdf", size: 1, storageKey: "k", extractedText: `${word} TEAM handout text` } });
  }
  return repo;
}

const chat = (body: unknown) =>
  POST(new NextRequest("http://localhost/api/oss/chat", { method: "POST", body: typeof body === "string" ? body : JSON.stringify(body) }));

beforeEach(() => {
  sessionToken = undefined;
  vi.stubEnv("OSS_MODE_ENABLED", "true");
  for (const k of AI_KEYS) vi.stubEnv(k, "");
});
afterEach(async () => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  await testDb.loginAttempt.deleteMany({ where: { key: { in: users.map((u) => `oss:chat:${u}`) } } });
  await testDb.project.deleteMany({ where: { id: { in: projects.splice(0) } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgs.splice(0) } } });
  users.length = 0;
});

describe("retrievePublic", () => {
  it("returns only the shared repo's chunks, never team chunks or handouts with the same text", async () => {
    const word = letters();
    const shared = await mkRepo(true, word);
    const team = await mkRepo(false, word);
    const hits = await retrievePublic(shared.id, `what does ${word} do`);
    expect(hits.length).toBe(1);
    expect(hits[0]).toMatchObject({ kind: "code", repoId: shared.id, path: "lib/shared.ts", start: 2, end: 4, commit: "ccccccc3333333" });
    expect(JSON.stringify(hits)).not.toContain("TEAM");
    // Asking with the team repo's id (or nonsense) finds nothing, even though the team repo is marked PUBLIC_SHARED.
    expect(await retrievePublic(team.id, `what does ${word} do`)).toEqual([]);
    expect(await retrievePublic("", word)).toEqual([]);
  });
});

describe("POST /api/oss/chat", () => {
  it("answers from the shared repo with file:line and commit citations, and never sends team text to the model", async () => {
    await signIn();
    const word = letters();
    const shared = await mkRepo(true, word);
    await mkRepo(false, word);
    vi.stubEnv("GROQ_API_KEY", "test-key");
    const sent: string[] = [];
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init?: RequestInit) => {
      sent.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ choices: [{ message: { content: `What it is: the ${word} function [1].\nThink about it: what calls it?` } }] }), { status: 200 });
    }));
    const res = await chat({ repoId: shared.id, question: `where is ${word}?` });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { answer: string; citations: { path: string; start: number; end: number; commit: string; url: string }[] };
    expect(data.answer).toContain(`the ${word} function [1]`);
    expect(data.citations).toEqual([
      expect.objectContaining({ path: "lib/shared.ts", start: 2, end: 4, commit: "ccccccc3333333", url: `https://github.com/${shared.location}/blob/ccccccc3333333/lib/shared.ts#L2-L4` }),
    ]);
    expect(sent.length).toBeGreaterThan(0);
    expect(sent.join("\n")).toContain("shared body");
    expect(sent.join("\n")).not.toContain("TEAM");
  });

  it("falls back to a search answer when no model is configured", async () => {
    await signIn();
    const word = letters();
    const shared = await mkRepo(true, word);
    const res = await chat({ repoId: shared.id, question: word });
    expect(res.status).toBe(200);
    const data = (await res.json()) as { answer: string };
    expect(data.answer).toContain("lib/shared.ts:2-4 [1]");
    expect(data.answer).not.toMatch(/groq|gemini|nvidia|anthropic/i);
  });

  it("is 401 signed out, 400 on bad input, 404 for team repos and when the flag is off", async () => {
    const word = letters();
    const shared = await mkRepo(true, word);
    const team = await mkRepo(false, word);
    expect((await chat({ repoId: shared.id, question: "x" })).status).toBe(401);
    await signIn();
    expect((await chat("not json")).status).toBe(400);
    expect((await chat({ repoId: shared.id, question: "   " })).status).toBe(400);
    expect((await chat({ repoId: shared.id, question: "a".repeat(2001) })).status).toBe(400);
    expect((await chat({ repoId: team.id, question: word })).status).toBe(404);
    vi.stubEnv("OSS_MODE_ENABLED", "false");
    expect((await chat({ repoId: shared.id, question: word })).status).toBe(404);
  });

  it("is 429 after the daily limit, counted per user in the database", async () => {
    const me = await signIn();
    const shared = await mkRepo(true, letters());
    await testDb.loginAttempt.create({ data: { key: `oss:chat:${me.id}`, failures: OSS_CHAT_DAILY_LIMIT, windowStartedAt: new Date() } });
    const res = await chat({ repoId: shared.id, question: "anything" });
    expect(res.status).toBe(429);
    expect(Number(res.headers.get("Retry-After"))).toBeGreaterThan(0);
    const row = await testDb.loginAttempt.findUniqueOrThrow({ where: { key: `oss:chat:${me.id}` } });
    expect(row.failures).toBe(OSS_CHAT_DAILY_LIMIT + 1);
  });
});
