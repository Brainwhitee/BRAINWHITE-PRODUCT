// Full sync of a small local fixture repo against the real test database; only the AI provider's HTTP endpoint is mocked.
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import fs from "fs/promises";
import os from "os";
import path from "path";
import { testDb } from "../../../tests/setup";
import { syncRepository } from "./pipeline";

const AI_KEYS = ["NVIDIA_API_KEY", "NV_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "GROK_API_KEY", "XAI_API_KEY", "ANTHROPIC_API_KEY"];
const FIXTURE: Record<string, string> = {
  "apps/web/page.ts": 'import { formatDate } from "../../packages/shared/format";\nexport function Page() {\n  return formatDate(new Date());\n}\n',
  "packages/shared/format.ts": "/** Formats a date as YYYY-MM-DD */\nexport function formatDate(d: Date) {\n  return d.toISOString().slice(0, 10);\n}\n",
  "packages/sdk/client.ts": 'import { formatDate } from "../shared/format";\nexport class Client {\n  stamp() {\n    return formatDate(new Date());\n  }\n}\n',
};

let dir = "";
let orgId = "";
let repoId = "";

beforeAll(async () => {
  dir = await fs.mkdtemp(path.join(os.tmpdir(), "bw-summaries-"));
  for (const [p, c] of Object.entries(FIXTURE)) {
    await fs.mkdir(path.dirname(path.join(dir, p)), { recursive: true });
    await fs.writeFile(path.join(dir, p), c);
  }
  const s = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const org = await testDb.organisation.create({ data: { name: "Summaries Org", slug: `sum-${s}` } });
  orgId = org.id;
  const project = await testDb.project.create({ data: { orgId, name: "Fixture" } });
  const repo = await testDb.repository.create({ data: { orgId, projectId: project.id, name: "fixture", source: "local", location: dir } });
  repoId = repo.id;
});

afterAll(async () => {
  if (orgId) await testDb.organisation.delete({ where: { id: orgId } });
  if (dir) await fs.rm(dir, { recursive: true, force: true });
});

beforeEach(() => {
  for (const k of AI_KEYS) vi.stubEnv(k, "");
  vi.stubEnv("ALLOW_LOCAL_REPOS", "true");
  vi.stubEnv("MAX_LLM_SUMMARIES", "");
  vi.stubEnv("MAX_LLM_MODULE_SUMMARIES", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

const modulesOf = () => testDb.module.findMany({ where: { repoId }, orderBy: { path: "asc" } });

describe("syncRepository module summaries", () => {
  it("without an AI key, stores factual summaries built from the graph", async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal("fetch", fetchMock);
    const runId = await syncRepository(repoId);
    const run = await testDb.syncRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe("SUCCESS");
    expect(run.summariesGenerated).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();

    const mods = await modulesOf();
    expect(mods.length).toBeGreaterThanOrEqual(3);
    for (const m of mods) {
      expect(m.summary.startsWith(`${m.path}: `)).toBe(true);
      expect(m.description).toMatch(/^.+: \d+ files? \(/);
      expect(m.summary).not.toMatch(/dashboard|onboarding|next\.js|client sdk|universal shared|subsystem responsible/i);
    }
    const shared = mods.find((m) => m.path.includes("shared"));
    expect(shared?.summary).toContain("formatDate");
    expect(shared?.summary).toMatch(/Imported by 2 modules/);

    const chunk = await testDb.chunk.findFirst({ where: { repoId, filePath: "packages/shared/format.ts" } });
    expect(chunk?.summary).toContain("Formats a date as YYYY-MM-DD");
  });

  it("with an AI key, summarises at most MAX_LLM_MODULE_SUMMARIES modules plus the repository", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-key");
    vi.stubEnv("MAX_LLM_MODULE_SUMMARIES", "2");
    const fetchMock = vi.fn(
      async () => new Response(JSON.stringify({ choices: [{ message: { content: "Grounded note." } }] }), { status: 200 }),
    );
    vi.stubGlobal("fetch", fetchMock);
    const runId = await syncRepository(repoId);
    const run = await testDb.syncRun.findUniqueOrThrow({ where: { id: runId } });
    expect(run.status).toBe("SUCCESS");
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(run.summariesGenerated).toBe(3);

    const mods = await modulesOf();
    expect(mods.filter((m) => m.summary === "Grounded note.")).toHaveLength(2);
    const shared = mods.find((m) => m.path.includes("shared"));
    expect(shared?.summary).toBe("Grounded note."); // most depended-on module is picked first
    expect(mods.every((m) => /^.+: \d+ files? \(/.test(m.description))).toBe(true);
    const repo = await testDb.repository.findUniqueOrThrow({ where: { id: repoId } });
    expect(repo.summary).toBe("Grounded note.");
  });
});
