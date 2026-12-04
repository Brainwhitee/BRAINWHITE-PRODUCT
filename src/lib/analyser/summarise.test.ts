import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { heuristicChunk, moduleFactSummary, newStats, summariseModules, type ModuleFacts } from "./summarise";
import { maxLlmModuleSummaries } from "../config";

const AI_KEYS = ["NVIDIA_API_KEY", "NV_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "GROK_API_KEY", "XAI_API_KEY", "ANTHROPIC_API_KEY"];

// The phrases the old path-substring templates produced (e.g. any path containing "web").
const STOCK = /dashboard|onboarding portal|real-time|next\.js|cryptographic|oauth|webhook|sdk|monorepo|orchestrat|perimeter|subsystem|responsible/i;

const webModule: ModuleFacts = {
  name: "web",
  path: "apps/web",
  files: [
    { path: "apps/web/page.tsx", language: "typescript", inbound: 0 },
    { path: "apps/web/lib/format.ts", language: "typescript", inbound: 3 },
    { path: "apps/web/styles.css", language: "css", inbound: 0 },
  ],
  symbols: [
    { name: "formatDate", kind: "function" },
    { name: "Page", kind: "function" },
  ],
  dependsOn: ["packages/core"],
  usedBy: [],
};

function mod(path: string, files: number, usedBy = 0): ModuleFacts {
  return {
    name: path,
    path,
    files: Array.from({ length: files }, (_, i) => ({ path: `${path}/f${i}.ts`, language: "typescript", inbound: 0 })),
    symbols: [{ name: `sym_${path.replace(/\W/g, "_")}`, kind: "function" }],
    dependsOn: [],
    usedBy: Array.from({ length: usedBy }, (_, i) => `user${i}`),
  };
}

const okResponse = () =>
  new Response(JSON.stringify({ choices: [{ message: { content: "Grounded note." } }] }), {
    status: 200,
    headers: { "content-type": "application/json" },
  });

beforeEach(() => {
  for (const k of AI_KEYS) vi.stubEnv(k, "");
  vi.stubEnv("MAX_LLM_SUMMARIES", "");
  vi.stubEnv("MAX_LLM_MODULE_SUMMARIES", "");
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("moduleFactSummary", () => {
  it("states only facts taken from the input", () => {
    const { description, summary } = moduleFactSummary(webModule);
    expect(description).toBe("apps/web: 3 files (typescript 2, css 1).");
    expect(summary).toContain("Top-level symbols: formatDate, Page.");
    expect(summary).toContain("Most imported files: lib/format.ts (3).");
    expect(summary).toContain("Imports from 1 module: packages/core.");
    expect(summary).not.toMatch(STOCK);

    // Remove every value that came from the input; what is left must be the fixed sentence frame, nothing invented.
    let rest = summary;
    for (const v of ["apps/web", "lib/format.ts", "packages/core", "formatDate", "Page", "typescript", "css"]) rest = rest.split(v).join(" ");
    const frame = new Set(["files", "file", "top-level", "symbols", "most", "imported", "imports", "from", "module", "modules", "by"]);
    const words = rest.toLowerCase().match(/[a-z][a-z-]*/g) ?? [];
    expect(words.filter((w) => !frame.has(w))).toEqual([]);
  });

  it("says when a module has no import edges instead of guessing", () => {
    const { summary } = moduleFactSummary({ ...webModule, dependsOn: [], usedBy: [] });
    expect(summary).toContain("No import edges to other modules were found.");
  });
});

describe("heuristicChunk", () => {
  it("uses location, size, the code's own doc comment and symbol names only", () => {
    const text = heuristicChunk("src/auth/session.ts", "createSession", "/** Creates a row in the sessions table */", 12, "typescript", [
      { name: "createSession" },
    ]);
    expect(text).toBe("createSession: 12 lines of typescript in src/auth/session.ts. Creates a row in the sessions table. Defines createSession.");
    expect(text).not.toMatch(STOCK);
  });
});

describe("summariseModules", () => {
  it("makes no call and returns nothing when no AI provider is configured", async () => {
    const fetchMock = vi.fn(okResponse);
    vi.stubGlobal("fetch", fetchMock);
    const stats = newStats();
    const out = await summariseModules([webModule], stats, 25);
    expect(out.size).toBe(0);
    expect(stats.calls).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("summarises at most `limit` modules, largest and most depended-on first", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-key");
    const fetchMock = vi.fn(okResponse);
    vi.stubGlobal("fetch", fetchMock);
    const mods = Array.from({ length: 40 }, (_, i) => mod(`m${String(i).padStart(2, "0")}`, i + 1));
    mods.push(mod("hub", 1, 30)); // small but imported by many modules

    const stats = newStats();
    const out = await summariseModules(mods, stats, maxLlmModuleSummaries());
    expect(maxLlmModuleSummaries()).toBe(25);
    expect(fetchMock).toHaveBeenCalledTimes(25);
    expect(stats.calls).toBe(25);
    expect(out.size).toBe(25);
    expect(out.get("hub")).toBe("Grounded note.");
    expect(out.has("m39")).toBe(true);
    expect(out.has("m00")).toBe(false);

    const [, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    const body = JSON.parse(String(init.body)) as { messages: { role: string; content: string }[] };
    expect(body.messages[0]?.content).toContain("Do not invent purpose");
    expect(body.messages[1]?.content).toContain("Module path: hub");
    expect(body.messages[1]?.content).toContain("- function sym_hub");
  });

  it("never exceeds the per-sync budget (MAX_LLM_SUMMARIES)", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-key");
    vi.stubEnv("MAX_LLM_SUMMARIES", "4");
    const fetchMock = vi.fn(okResponse);
    vi.stubGlobal("fetch", fetchMock);
    const stats = newStats();
    const out = await summariseModules(Array.from({ length: 10 }, (_, i) => mod(`m${i}`, 2)), stats, 25);
    expect(fetchMock).toHaveBeenCalledTimes(4);
    expect(out.size).toBe(4);
  });

  it("stops calling after repeated provider failures and keeps the factual summaries", async () => {
    vi.stubEnv("GROQ_API_KEY", "test-key");
    vi.stubGlobal("fetch", vi.fn(async () => new Response("unavailable", { status: 503 })));
    vi.spyOn(console, "warn").mockImplementation(() => {});
    const stats = newStats();
    const out = await summariseModules(Array.from({ length: 10 }, (_, i) => mod(`m${i}`, 2)), stats, 25);
    expect(out.size).toBe(0);
    expect(stats.failures).toBeGreaterThanOrEqual(2);
    expect(stats.calls).toBeLessThanOrEqual(3); // at most one in-flight call per worker when the breaker trips
  });
});

describe("summary budget config", () => {
  it("rejects a malformed MAX_LLM_MODULE_SUMMARIES instead of ignoring it", () => {
    vi.stubEnv("MAX_LLM_MODULE_SUMMARIES", "lots");
    expect(() => maxLlmModuleSummaries()).toThrow(/MAX_LLM_MODULE_SUMMARIES/);
    vi.stubEnv("MAX_LLM_MODULE_SUMMARIES", "7");
    expect(maxLlmModuleSummaries()).toBe(7);
  });
});
