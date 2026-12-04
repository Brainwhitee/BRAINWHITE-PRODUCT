import { callAi, isAiConfigured, type AiCallContext } from "../ai";
import { maxLlmSummaries } from "../config";

// Summaries state only what the analyser saw: file paths, languages, symbol names, doc comments and import edges.
// Nothing here guesses what a module is "for" from its folder name; when an AI provider is configured it gets the same
// facts and is told not to invent purpose.

// ctx attributes the run's AI calls to its org in the AiUsage ledger.
export type LlmStats = { calls: number; budget: number; failures: number; ctx: AiCallContext };
export const newStats = (ctx: AiCallContext = {}): LlmStats => ({ calls: 0, budget: maxLlmSummaries(), failures: 0, ctx });

export const llmEnabled = () => isAiConfigured();

const GROUNDED_SYSTEM =
  "You write onboarding notes about a codebase for a new engineer. Use ONLY the file paths, symbol names, summaries and import relations in the input. " +
  "In 2-3 plain sentences, say what the names show the code contains and how it connects to other parts. " +
  "Do not invent purpose, features, users, products or technologies that are not named in the input. If the names do not make the purpose clear, say so. " +
  "No markdown, no preamble.";

const MODULE_CONCURRENCY = 3;

async function callLlm(prompt: string, stats: LlmStats): Promise<string | null> {
  if (!llmEnabled() || stats.failures >= 2 || stats.calls >= stats.budget) return null;
  stats.calls++;
  try {
    const { text } = await callAi(
      {
        task: "summary",
        messages: [
          { role: "system", content: GROUNDED_SYSTEM },
          { role: "user", content: prompt },
        ],
        maxTokens: 200,
        temperature: 0.1,
        timeoutMs: 12000,
      },
      stats.ctx
    );
    const trimmed = text?.trim();
    if (!trimmed) {
      stats.failures++;
      return null;
    }
    return trimmed;
  } catch {
    stats.failures++;
    return null;
  }
}

export async function summariseRollup(
  p: { kind: "file" | "module" | "repo" | "project"; name: string; parts: string[]; heuristic: string },
  stats: LlmStats,
): Promise<string> {
  const out = await callLlm(`${p.kind} "${p.name}". Notes on its parts:\n- ${p.parts.slice(0, 15).join("\n- ")}`, stats);
  return out ?? p.heuristic;
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;
function list(items: string[], max: number): string {
  const head = items.slice(0, max).join(", ");
  return items.length > max ? `${head} and ${items.length - max} more` : head;
}

// Chunk summary: location, size, the first line of the code's own doc comment, and the symbols it defines.
export function heuristicChunk(
  filePath: string,
  title: string,
  doc: string,
  lines: number,
  lang: string,
  symbols: { name: string }[] = [],
): string {
  const cleanDoc = doc
    ? doc
        .split("\n")
        .map((l) => l.replace(/^[\s/*#]+/, "").replace(/\*+\/\s*$/, "").replace(/\.\s*$/, "").trim())
        .filter(Boolean)[0]
    : null;
  const docText = cleanDoc && cleanDoc.length > 10 ? ` ${cleanDoc.slice(0, 150)}.` : "";
  const names = [...new Set(symbols.map((s) => s.name))];
  const defines = names.length ? ` Defines ${list(names, 3)}.` : "";
  return `${title}: ${plural(lines, "line")} of ${lang} in ${filePath}.${docText}${defines}`;
}

export type ModuleFacts = {
  name: string;
  path: string;
  files: { path: string; language: string; inbound: number }[]; // inbound = imports of this file from other files
  symbols: { name: string; kind: string }[]; // top-level symbols, most-imported files first
  dependsOn: string[]; // paths of modules this module imports from
  usedBy: string[]; // paths of modules that import this module
};

const byImportance = (a: { inbound: number; path: string }, b: { inbound: number; path: string }) =>
  b.inbound - a.inbound || a.path.localeCompare(b.path);
const relTo = (mod: string, p: string) => (mod !== "." && p.startsWith(`${mod}/`) ? p.slice(mod.length + 1) : p);

export function moduleFactSummary(m: ModuleFacts): { description: string; summary: string } {
  const langs = new Map<string, number>();
  for (const f of m.files) langs.set(f.language, (langs.get(f.language) ?? 0) + 1);
  const langText = [...langs].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0])).map(([l, n]) => `${l} ${n}`).join(", ");
  const description = `${m.path}: ${plural(m.files.length, "file")}${langText ? ` (${langText})` : ""}.`;

  const parts = [description];
  const names = [...new Set(m.symbols.map((s) => s.name))];
  if (names.length) parts.push(`Top-level symbols: ${list(names, 8)}.`);
  const files = [...m.files].sort(byImportance);
  const imported = files.filter((f) => f.inbound > 0);
  if (imported.length) parts.push(`Most imported files: ${list(imported.map((f) => `${relTo(m.path, f.path)} (${f.inbound})`), 5)}.`);
  else if (files.length) parts.push(`Files: ${list(files.map((f) => relTo(m.path, f.path)), 5)}.`);
  if (m.dependsOn.length) parts.push(`Imports from ${plural(m.dependsOn.length, "module")}: ${list(m.dependsOn, 4)}.`);
  if (m.usedBy.length) parts.push(`Imported by ${plural(m.usedBy.length, "module")}: ${list(m.usedBy, 4)}.`);
  if (!m.dependsOn.length && !m.usedBy.length) parts.push("No import edges to other modules were found.");
  return { description, summary: parts.join(" ") };
}

export function moduleSummaryPrompt(m: ModuleFacts): string {
  const files = [...m.files].sort(byImportance);
  const lines = [`Module path: ${m.path}`, `Files (${m.files.length}, most imported first):`];
  for (const f of files.slice(0, 30)) lines.push(`- ${f.path}${f.inbound ? ` (imported ${f.inbound}x)` : ""}`);
  if (files.length > 30) lines.push(`- ... ${files.length - 30} more files`);
  if (m.symbols.length) {
    lines.push("Top-level symbols:");
    for (const s of m.symbols.slice(0, 40)) lines.push(`- ${s.kind} ${s.name}`);
  }
  lines.push(`Imports from modules: ${m.dependsOn.slice(0, 10).join(", ") || "none"}`);
  lines.push(`Imported by modules: ${m.usedBy.slice(0, 10).join(", ") || "none"}`);
  return lines.join("\n");
}

// Largest and most depended-on modules first: they are the ones a new engineer meets first.
export function rankModules<T extends ModuleFacts>(mods: T[]): T[] {
  const score = (m: ModuleFacts) => m.files.length + 2 * m.usedBy.length + m.dependsOn.length;
  return [...mods].sort((a, b) => score(b) - score(a) || a.path.localeCompare(b.path));
}

// AI summaries for at most `limit` modules (and never more calls than stats.budget allows). Returns module path -> text;
// modules without an entry keep their factual summary.
export async function summariseModules(mods: ModuleFacts[], stats: LlmStats, limit: number): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  if (!llmEnabled() || limit <= 0) return out;
  const picked = rankModules(mods.filter((m) => m.files.length > 0)).slice(0, limit);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(MODULE_CONCURRENCY, picked.length) }, async () => {
      while (next < picked.length) {
        const m = picked[next++];
        if (!m) break;
        const text = await callLlm(moduleSummaryPrompt(m), stats);
        if (text) out.set(m.path, text);
      }
    }),
  );
  return out;
}
