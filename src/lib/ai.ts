// Multi-provider AI Gateway supporting NVIDIA NIM, Google Gemini, Groq, xAI (Grok), and Anthropic.
// Automatically splits workloads across providers to maximize free quotas and provides automatic failover.

import { db } from "./db";
import { recordAiUsage, type AiUsageTask } from "./domain/ai-usage";

export type AiTask = "summary" | "chat" | "report" | "public_chat";

export type ChatMessage = {
  role: "system" | "user" | "assistant";
  content: string;
};

export type AiRequestOptions = {
  task: AiTask;
  messages: ChatMessage[];
  maxTokens?: number;
  temperature?: number;
  // Per-attempt timeout.
  timeoutMs?: number;
  // Overall budget for the whole failover chain. Defaults to TASK_DEADLINE_MS[task]
  // (or timeoutMs if a caller asks for a longer single attempt).
  deadlineMs?: number;
};

export type ProviderName = "nvidia" | "groq" | "gemini" | "grok" | "anthropic";

// Token counts are null when the provider response did not include them.
export type AiUsage = {
  provider: ProviderName;
  model: string;
  inputTokens: number | null;
  outputTokens: number | null;
  latencyMs: number;
};

export type AiResult = { text: string | null; providerUsed?: ProviderName; usage: AiUsage | null };

// Who the call is for, used only for the AiUsage ledger. orgId/userId are omitted for the public
// support chat. usageTask labels calls that route as another task (slides and diagrams route as "summary").
export type AiCallContext = { orgId?: string | null; userId?: string | null; usageTask?: AiUsageTask };

// Overall wall-clock budget per task. The chain stops when this is spent.
export const TASK_DEADLINE_MS: Record<AiTask, number> = {
  chat: 25_000,
  public_chat: 20_000,
  summary: 20_000,
  report: 60_000,
};
// Hard cap on provider/model attempts per call, independent of the deadline.
export const MAX_AI_ATTEMPTS = 8;
// Do not start an attempt that would get less than this much time.
const MIN_ATTEMPT_MS = 500;

type AttemptResult = { text: string; inputTokens: number | null; outputTokens: number | null } | null;
type Attempt = { provider: ProviderName; model: string; run: (timeoutMs: number) => Promise<AttemptResult> };

function tokenCount(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.round(v) : null;
}

export function isAiConfigured(): boolean {
  return Boolean(
    process.env.NVIDIA_API_KEY ||
      process.env.NV_API_KEY ||
      process.env.GEMINI_API_KEY ||
      process.env.GROQ_API_KEY ||
      process.env.GROK_API_KEY ||
      process.env.XAI_API_KEY ||
      process.env.ANTHROPIC_API_KEY
  );
}

// Determine configured providers
export function getConfiguredProviders(): ProviderName[] {
  const providers: ProviderName[] = [];
  if (process.env.NVIDIA_API_KEY || process.env.NV_API_KEY) providers.push("nvidia");
  if (process.env.GROQ_API_KEY) providers.push("groq");
  if (process.env.GEMINI_API_KEY) providers.push("gemini");
  if (process.env.GROK_API_KEY || process.env.XAI_API_KEY) providers.push("grok");
  if (process.env.ANTHROPIC_API_KEY) providers.push("anthropic");
  return providers;
}

// Workload distribution:
// - Codebase summaries & reports: NVIDIA NIM / Groq / Gemini (optimized specialized models for code and deep reasoning)
// - Interactive candidate chat & public chat widget: NVIDIA NIM / Groq (ultra-low latency on fast models)
function getPriorityOrderForTask(task: AiTask): ProviderName[] {
  const configured = getConfiguredProviders();
  if (configured.length === 0) return [];

  let preferred: ProviderName[];
  switch (task) {
    case "summary":
      // Prefer NVIDIA specialized code models (Codestral / Llama 3.3 70B), then Groq, Gemini
      preferred = ["nvidia", "groq", "gemini", "grok", "anthropic"];
      break;
    case "report":
      // Prefer NVIDIA deep reasoning (DeepSeek R1 / Llama 3.3 70B), then Gemini, Groq
      preferred = ["nvidia", "gemini", "groq", "grok", "anthropic"];
      break;
    case "chat":
    case "public_chat":
      // Prefer Groq / NVIDIA 8B for ultra-fast conversational latency (<300ms)
      preferred = ["groq", "nvidia", "gemini", "grok", "anthropic"];
      break;
  }

  // Filter by available keys while preserving optimal priority order
  return preferred.filter((p) => configured.includes(p));
}

type OpenAiCompatibleResponse = {
  choices?: { message?: { content?: unknown } }[];
  usage?: { prompt_tokens?: unknown; completion_tokens?: unknown };
};

async function callOpenAiCompatible(
  endpoint: string,
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  temperature: number,
  timeoutMs: number
): Promise<AttemptResult> {
  try {
    const res = await fetch(endpoint, {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        model,
        messages,
        max_tokens: maxTokens,
        temperature,
      }),
    });

    if (!res.ok) {
      // Status and model only: provider error bodies can echo request content.
      console.warn(`[AI Gateway] ${model} failed (${res.status})`);
      return null;
    }

    const data = (await res.json()) as OpenAiCompatibleResponse;
    const text = data.choices?.[0]?.message?.content;
    if (typeof text !== "string" || !text.trim()) return null;
    return {
      text: text.trim(),
      inputTokens: tokenCount(data.usage?.prompt_tokens),
      outputTokens: tokenCount(data.usage?.completion_tokens),
    };
  } catch (err) {
    console.warn(`[AI Gateway] ${model} request error: ${err instanceof Error ? err.name : "unknown"}`);
    return null;
  }
}

type AnthropicResponse = {
  content?: { text?: unknown }[];
  usage?: { input_tokens?: unknown; output_tokens?: unknown };
};

async function callAnthropic(
  apiKey: string,
  model: string,
  messages: ChatMessage[],
  maxTokens: number,
  timeoutMs: number
): Promise<AttemptResult> {
  try {
    const system = messages.find((m) => m.role === "system")?.content;
    const chatMsgs = messages
      .filter((m) => m.role !== "system")
      .map((m) => ({ role: m.role, content: m.content }));

    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      signal: AbortSignal.timeout(timeoutMs),
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": "2023-06-01",
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: maxTokens,
        system,
        messages: chatMsgs,
      }),
    });

    if (!res.ok) {
      console.warn(`[AI Gateway] ${model} failed (${res.status})`);
      return null;
    }
    const data = (await res.json()) as AnthropicResponse;
    const text = data.content?.[0]?.text;
    if (typeof text !== "string" || !text.trim()) return null;
    return {
      text: text.trim(),
      inputTokens: tokenCount(data.usage?.input_tokens),
      outputTokens: tokenCount(data.usage?.output_tokens),
    };
  } catch (err) {
    console.warn(`[AI Gateway] ${model} request error: ${err instanceof Error ? err.name : "unknown"}`);
    return null;
  }
}

// Flatten the provider priority and per-provider model fallbacks into one ordered list.
function buildAttempts(options: AiRequestOptions, maxTokens: number, temperature: number): Attempt[] {
  const { task, messages } = options;
  const attempts: Attempt[] = [];
  const openAi = (provider: ProviderName, endpoint: string, apiKey: string, models: string[]) => {
    for (const model of models) {
      attempts.push({
        provider,
        model,
        run: (t) => callOpenAiCompatible(endpoint, apiKey, model, messages, maxTokens, temperature, t),
      });
    }
  };

  for (const provider of getPriorityOrderForTask(task)) {
    if (provider === "nvidia") {
      const apiKey = process.env.NVIDIA_API_KEY || process.env.NV_API_KEY;
      if (!apiKey) continue;
      let model: string;
      if (task === "summary") {
        model = process.env.NVIDIA_CODE_MODEL || process.env.NVIDIA_MODEL || "meta/llama-3.3-70b-instruct";
      } else if (task === "report") {
        model = process.env.NVIDIA_REASONING_MODEL || process.env.NVIDIA_MODEL || "meta/llama-3.3-70b-instruct";
      } else {
        model = process.env.NVIDIA_FAST_MODEL || "meta/llama-3.1-8b-instruct";
      }
      const nvidiaModels = [
        model,
        "meta/llama-3.3-70b-instruct",
        "mistralai/codestral-22b-v0.1",
        "meta/llama-3.1-8b-instruct",
        "deepseek-ai/deepseek-r1",
      ].filter((v, i, a) => a.indexOf(v) === i);
      openAi("nvidia", "https://integrate.api.nvidia.com/v1/chat/completions", apiKey, nvidiaModels);
    } else if (provider === "groq" && process.env.GROQ_API_KEY) {
      const model =
        task === "public_chat"
          ? process.env.GROQ_FAST_MODEL || "llama-3.1-8b-instant"
          : process.env.GROQ_MODEL || "llama-3.3-70b-versatile";
      const groqModels = [...new Set([model, "qwen/qwen3.8-27b", "llama-3.3-70b-versatile", "llama-3.1-8b-instant"])].filter(Boolean);
      openAi("groq", "https://api.groq.com/openai/v1/chat/completions", process.env.GROQ_API_KEY, groqModels);
    } else if (provider === "gemini" && process.env.GEMINI_API_KEY) {
      const model =
        task === "report"
          ? process.env.GEMINI_REPORT_MODEL || "gemini-1.5-pro"
          : process.env.GEMINI_MODEL || "gemini-1.5-flash";
      const geminiModels = [model, "gemini-3.8-flash", "gemini-2.5-flash", "gemini-1.5-flash", "gemini-2.0-flash"].filter(
        (v, i, a) => a.indexOf(v) === i
      );
      openAi("gemini", "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions", process.env.GEMINI_API_KEY, geminiModels);
    } else if (provider === "grok") {
      const key = process.env.GROK_API_KEY || process.env.XAI_API_KEY;
      if (!key) continue;
      openAi("grok", "https://api.x.ai/v1/chat/completions", key, [process.env.GROK_MODEL || "grok-2"]);
    } else if (provider === "anthropic" && process.env.ANTHROPIC_API_KEY) {
      const apiKey = process.env.ANTHROPIC_API_KEY;
      const model =
        task === "report"
          ? process.env.REPORT_MODEL || "claude-sonnet-5-5"
          : process.env.SUMMARY_MODEL || "claude-haiku-5-5";
      attempts.push({ provider, model, run: (t) => callAnthropic(apiKey, model, messages, maxTokens, t) });
    }
  }
  return attempts;
}

// One structured line per call: counts and timings only, never prompt text, keys or user data.
function logAiCall(entry: {
  task: AiTask;
  ok: boolean;
  attempts: number;
  deadlineHit: boolean;
  latencyMs: number;
  provider: ProviderName | null;
  model: string | null;
  inputTokens: number | null;
  outputTokens: number | null;
}) {
  console.info(JSON.stringify({ event: "ai_call", ...entry }));
}

// Execute AI call with automatic multi-provider failover, bounded by an overall deadline
// and MAX_AI_ATTEMPTS. Calls with an attribution context write one AiUsage row (best-effort);
// the public support chat passes explicit nulls so anonymous usage is still counted.
export async function callAi(options: AiRequestOptions, context: AiCallContext = {}): Promise<AiResult> {
  const result = await runChain(options);
  const attributed = context.orgId !== undefined || context.userId !== undefined;
  if (result.lastAttempt && attributed) {
    await recordAiUsage(db, {
      orgId: context.orgId ?? null,
      userId: context.userId ?? null,
      task: context.usageTask ?? options.task,
      provider: result.lastAttempt.provider,
      model: result.lastAttempt.model,
      inputTokens: result.usage?.inputTokens ?? null,
      outputTokens: result.usage?.outputTokens ?? null,
      latencyMs: result.latencyMs,
      ok: result.usage !== null,
    });
  }
  const { text, providerUsed, usage } = result;
  return providerUsed ? { text, providerUsed, usage } : { text, usage };
}

type ChainResult = AiResult & { lastAttempt: Attempt | null; latencyMs: number };

async function runChain(options: AiRequestOptions): Promise<ChainResult> {
  const maxTokens = options.maxTokens ?? 700;
  const temperature = options.temperature ?? 0.2;
  const attempts = buildAttempts(options, maxTokens, temperature).slice(0, MAX_AI_ATTEMPTS);
  if (attempts.length === 0) {
    return { text: null, usage: null, lastAttempt: null, latencyMs: 0 };
  }

  const started = Date.now();
  const perAttemptMs = options.timeoutMs ?? (options.task === "report" || options.task === "summary" ? 30000 : 15000);
  const deadline = started + (options.deadlineMs ?? Math.max(TASK_DEADLINE_MS[options.task], options.timeoutMs ?? 0));
  let tried = 0;
  let deadlineHit = false;
  let lastAttempt: Attempt | null = null;

  for (const attempt of attempts) {
    const remaining = deadline - Date.now();
    if (remaining < MIN_ATTEMPT_MS) {
      deadlineHit = true;
      break;
    }
    tried++;
    lastAttempt = attempt;
    const result = await attempt.run(Math.min(perAttemptMs, remaining));
    if (result) {
      const usage: AiUsage = {
        provider: attempt.provider,
        model: attempt.model,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        latencyMs: Date.now() - started,
      };
      logAiCall({ task: options.task, ok: true, attempts: tried, deadlineHit, ...usage });
      return { text: result.text, providerUsed: attempt.provider, usage, lastAttempt, latencyMs: usage.latencyMs };
    }
  }

  const latencyMs = Date.now() - started;
  logAiCall({
    task: options.task,
    ok: false,
    attempts: tried,
    deadlineHit: deadlineHit || deadline - Date.now() < MIN_ATTEMPT_MS,
    latencyMs,
    provider: null,
    model: null,
    inputTokens: null,
    outputTokens: null,
  });
  return { text: null, usage: null, lastAttempt, latencyMs };
}
