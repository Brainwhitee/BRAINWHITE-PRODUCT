"use client";
import { useState } from "react";
import { btnCls, inputCls } from "@/components/ActionForm";

type Citation = { n: number; path: string; start: number; end: number; title: string; commit: string | null; url: string | null };
type Turn = { question: string; answer: string; citations: Citation[] };

// Questions about this repository, answered only from its indexed code. The conversation lives in this tab only.
export function OssChat({ repoId }: { repoId: string }) {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [question, setQuestion] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState("");

  async function ask(e: React.FormEvent) {
    e.preventDefault();
    const q = question.trim();
    if (!q || pending) return;
    setPending(true);
    setError("");
    const history = turns.slice(-3).flatMap((t) => [{ role: "user" as const, content: t.question }, { role: "assistant" as const, content: t.answer }]);
    try {
      const res = await fetch("/api/oss/chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ repoId, question: q, history }),
      });
      const data = (await res.json().catch(() => ({}))) as { answer?: string; citations?: Citation[]; error?: string };
      if (!res.ok || !data.answer) {
        setError(data.error && res.status !== 404 ? data.error : "The question could not be answered. Try again.");
        return;
      }
      setTurns((t) => [...t, { question: q, answer: data.answer!, citations: data.citations ?? [] }]);
      setQuestion("");
    } catch {
      setError("Could not reach the server. Check your connection and try again.");
    } finally {
      setPending(false);
    }
  }

  return (
    <section className="mt-6 space-y-3">
      <h2 className="font-medium">Ask about this code</h2>
      {turns.length === 0 && <p className="text-sm text-slate-500">Answers cite the files and lines they come from, at the indexed commit.</p>}
      {turns.map((t, i) => (
        <div key={i} className="space-y-2 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
          <p className="text-sm font-medium">{t.question}</p>
          <p className="whitespace-pre-wrap text-sm">{t.answer}</p>
          {t.citations.length > 0 && (
            <ol className="space-y-1 text-sm text-slate-500">
              {t.citations.map((c) => {
                const label = `[${c.n}] ${c.path}:${c.start}-${c.end}${c.commit ? ` at ${c.commit.slice(0, 7)}` : ""}`;
                return <li key={c.n}>{c.url ? <a href={c.url} target="_blank" rel="noopener noreferrer" className="underline">{label}</a> : label}</li>;
              })}
            </ol>
          )}
        </div>
      ))}
      <form onSubmit={ask} className="flex flex-col gap-2 sm:flex-row">
        <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={2000} className={inputCls} placeholder="Where is routing handled?" aria-label="Question" />
        <button className={btnCls} disabled={pending || !question.trim()}>{pending ? "Asking..." : "Ask"}</button>
      </form>
      {error && <p className="text-sm text-slate-500">{error}</p>}
    </section>
  );
}
