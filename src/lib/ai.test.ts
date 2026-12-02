import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { testDb } from "tests/setup";
import { callAi, MAX_AI_ATTEMPTS } from "./ai";

// callAi writes AiUsage rows to the test database; calls without context have no org.
const suiteStart = new Date();
const orgIds: string[] = [];
afterAll(async () => {
  await testDb.aiUsage.deleteMany({ where: { orgId: null, userId: null, createdAt: { gte: suiteStart } } });
  await testDb.organisation.deleteMany({ where: { id: { in: orgIds } } });
});

// Only the provider HTTP boundary (global fetch) is mocked; callAi's chain, deadline and parsing run for real.
const PROVIDER_KEYS = [
  "NVIDIA_API_KEY", "NV_API_KEY", "GEMINI_API_KEY", "GROQ_API_KEY", "GROK_API_KEY", "XAI_API_KEY", "ANTHROPIC_API_KEY",
  "GROQ_MODEL", "GROQ_FAST_MODEL", "NVIDIA_FAST_MODEL", "NVIDIA_MODEL", "GEMINI_MODEL", "REPORT_MODEL", "SUMMARY_MODEL",
];
const fetchMock = vi.fn<typeof fetch>();
const messages = [
  { role: "system" as const, content: "system prompt" },
  { role: "user" as const, content: "SECRET-PROMPT-TEXT about alice@example.com" },
];

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
}

// A provider request that never answers until its AbortSignal fires.
function hang(_url: string | URL | Request, init?: RequestInit) {
  return new Promise<Response>((_resolve, reject) => {
    init?.signal?.addEventListener("abort", () => reject(new DOMException("timed out", "TimeoutError")));
  });
}

beforeEach(() => {
  for (const k of PROVIDER_KEYS) vi.stubEnv(k, "");
  fetchMock.mockReset();
  vi.stubGlobal("fetch", fetchMock);
  vi.spyOn(console, "warn").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("callAi", () => {
  it("returns no text and makes no request when no provider is configured", async () => {
    const res = await callAi({ task: "chat", messages });
    expect(res).toEqual({ text: null, usage: null });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("stops the failover chain when the overall deadline is spent", async () => {
    vi.stubEnv("GROQ_API_KEY", "gk-test");
    vi.stubEnv("NVIDIA_API_KEY", "nv-test");
    vi.stubEnv("GEMINI_API_KEY", "gm-test");
    fetchMock.mockImplementation(hang);
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    const t0 = Date.now();
    const res = await callAi({ task: "chat", messages, timeoutMs: 400, deadlineMs: 1000 });
    const elapsed = Date.now() - t0;

    expect(res.text).toBeNull();
    // 400 ms + 400 ms, then only 200 ms remain (< 500 ms minimum), so no third attempt.
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(elapsed).toBeLessThan(1500);
    const line = JSON.parse(String(info.mock.calls.at(-1)?.[0]));
    expect(line).toMatchObject({ event: "ai_call", task: "chat", ok: false, attempts: 2, deadlineHit: true });
  });

  it("clamps the last attempt to the time remaining before the deadline", async () => {
    vi.stubEnv("GROQ_API_KEY", "gk-test");
    fetchMock.mockImplementation(hang);
    vi.spyOn(console, "info").mockImplementation(() => {});
    const t0 = Date.now();
    await callAi({ task: "chat", messages, timeoutMs: 10_000, deadlineMs: 700 });
    expect(Date.now() - t0).toBeLessThan(1200);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it(`caps the chain at ${MAX_AI_ATTEMPTS} attempts when every provider fails fast`, async () => {
    for (const k of ["GROQ_API_KEY", "NVIDIA_API_KEY", "GEMINI_API_KEY", "GROK_API_KEY", "ANTHROPIC_API_KEY"]) vi.stubEnv(k, "k");
    fetchMock.mockImplementation(async () => json({ error: "down" }, 503));
    vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await callAi({ task: "chat", messages });
    expect(res).toEqual({ text: null, usage: null });
    expect(fetchMock).toHaveBeenCalledTimes(MAX_AI_ATTEMPTS);
  });

  it("parses usage from an OpenAI-compatible response and logs one line with numbers only", async () => {
    vi.stubEnv("GROQ_API_KEY", "gk-SECRETKEY");
    fetchMock.mockResolvedValueOnce(json({ error: "rate limited" }, 429));
    fetchMock.mockResolvedValueOnce(
      json({ choices: [{ message: { content: "  The answer [1]  " } }], usage: { prompt_tokens: 812, completion_tokens: 64 } })
    );
    const info = vi.spyOn(console, "info").mockImplementation(() => {});

    const res = await callAi({ task: "chat", messages });

    expect(res.text).toBe("The answer [1]");
    expect(res.providerUsed).toBe("groq");
    expect(res.usage).toMatchObject({ provider: "groq", model: "qwen/qwen3.8-27b", inputTokens: 812, outputTokens: 64 });
    expect(res.usage?.latencyMs).toBeGreaterThanOrEqual(0);
    expect(info).toHaveBeenCalledTimes(1);
    const raw = String(info.mock.calls[0][0]);
    expect(JSON.parse(raw)).toMatchObject({ event: "ai_call", ok: true, attempts: 2, inputTokens: 812, outputTokens: 64 });
    const allLogs = [...info.mock.calls, ...vi.mocked(console.warn).mock.calls].flat().map(String).join("\n");
    expect(allLogs).not.toMatch(/SECRET-PROMPT-TEXT|alice@example\.com|SECRETKEY|system prompt|rate limited/);
  });

  it("parses Anthropic usage fields", async () => {
    vi.stubEnv("ANTHROPIC_API_KEY", "ak-test");
    fetchMock.mockResolvedValueOnce(json({ content: [{ text: "Report body" }], usage: { input_tokens: 1500, output_tokens: 300 } }));
    vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await callAi({ task: "report", messages });
    expect(res.usage).toMatchObject({ provider: "anthropic", inputTokens: 1500, outputTokens: 300 });
  });

  it("returns null token counts when the provider omits usage", async () => {
    vi.stubEnv("GROQ_API_KEY", "gk-test");
    fetchMock.mockResolvedValueOnce(json({ choices: [{ message: { content: "ok" } }] }));
    vi.spyOn(console, "info").mockImplementation(() => {});
    const res = await callAi({ task: "chat", messages });
    expect(res.usage).toMatchObject({ provider: "groq", inputTokens: null, outputTokens: null });
  });
});

describe("callAi usage ledger", () => {
  async function makeOrgUser() {
    const s = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const org = await testDb.organisation.create({ data: { name: "Ledger", slug: `ledger-${s}` } });
    orgIds.push(org.id);
    const user = await testDb.user.create({ data: { orgId: org.id, name: "U", email: `ledger-${s}@example.com`, role: "CANDIDATE" } });
    return { org, user };
  }

  it("writes one row with org, user, task, model and tokens, and no prompt text", async () => {
    const { org, user } = await makeOrgUser();
    vi.stubEnv("GROQ_API_KEY", "gk-test");
    fetchMock.mockResolvedValueOnce(json({ choices: [{ message: { content: "ok" } }], usage: { prompt_tokens: 321, completion_tokens: 45 } }));
    vi.spyOn(console, "info").mockImplementation(() => {});

    const res = await callAi({ task: "summary", messages }, { orgId: org.id, userId: user.id, usageTask: "slides" });

    expect(res.text).toBe("ok");
    const rows = await testDb.aiUsage.findMany({ where: { orgId: org.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: user.id, task: "slides", provider: "groq", inputTokens: 321, outputTokens: 45, ok: true,
    });
    expect(rows[0].latencyMs).toBeGreaterThanOrEqual(0);
    expect(JSON.stringify(rows[0])).not.toMatch(/SECRET-PROMPT-TEXT|alice@example\.com|system prompt/);
  });

  it("writes ok=false with the last attempted model when every provider fails", async () => {
    const { org } = await makeOrgUser();
    vi.stubEnv("GROQ_API_KEY", "gk-test");
    fetchMock.mockImplementation(async () => json({ error: "down" }, 503));
    vi.spyOn(console, "info").mockImplementation(() => {});

    const res = await callAi({ task: "chat", messages }, { orgId: org.id });

    expect(res.text).toBeNull();
    const rows = await testDb.aiUsage.findMany({ where: { orgId: org.id } });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ task: "chat", provider: "groq", model: "llama-3.1-8b-instant", ok: false, inputTokens: null, outputTokens: null, userId: null });
  });

  it("writes nothing when no provider is configured", async () => {
    const { org } = await makeOrgUser();
    await callAi({ task: "chat", messages }, { orgId: org.id });
    expect(await testDb.aiUsage.count({ where: { orgId: org.id } })).toBe(0);
  });

  it("still returns the answer when the usage insert fails", async () => {
    vi.stubEnv("GROQ_API_KEY", "gk-test");
    fetchMock.mockResolvedValueOnce(json({ choices: [{ message: { content: "still answered" } }] }));
    vi.spyOn(console, "info").mockImplementation(() => {});

    // A nonexistent org makes the insert fail on its foreign key.
    const res = await callAi({ task: "chat", messages }, { orgId: "org-that-does-not-exist" });

    expect(res.text).toBe("still answered");
    expect(vi.mocked(console.warn)).toHaveBeenCalledWith(expect.stringMatching(/^\[ai-usage\] could not record usage for task chat/));
    expect(await testDb.aiUsage.count({ where: { orgId: "org-that-does-not-exist" } })).toBe(0);
  });
});