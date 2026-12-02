"use client";

import { useCallback, useEffect, useId, useRef, useState, useSyncExternalStore, useTransition, type FormEvent, type KeyboardEvent, type ReactNode } from "react";
import { Panel, PanelGroup, PanelResizeHandle } from "react-resizable-panels";
import { ThumbsDown, ThumbsUp } from "lucide-react";
import { askMentor } from "@/app/learn/actions";
import { WORKSPACE_PANES, initialPane, paneForKey, scrollToLine, type WorkspacePane } from "./workspace-tabs";

// commit = short sha of the analysed commit the cited lines come from (absent for handouts and older messages)
type Citation = { n: number; kind: string; repoId?: string; path: string; start: number; end: number; title: string; commit?: string };
type Selection = { text: string; start: number; end: number };
// retry is set only on client-side error messages; they are never persisted.
type Msg = {
  id: string; role: "user" | "assistant"; content: string; citations: Citation[]; feedback: number;
  retry?: { question: string; sel?: Selection | null; userMsgId: string };
};

export type WorkspaceProps = {
  assignmentId: string;
  itemId: string;
  preview: boolean;
  done: boolean;
  level: string;
  item: { type: string; title: string; body: string };
  chunk: {
    repoId: string; path: string; start: number; end: number; summary: string; difficulty: string; status: string;
    moduleName: string; moduleSummary: string; content: string; language: string;
    symbols: { name: string; kind: string; line: number; signature: string; doc: string }[];
    deps: string[]; dependents: string[]; moduleDeps: string[]; docs: { path: string; text: string }[];
  } | null;
  handouts: { id: string; filename: string; mime: string; mustRead: boolean }[];
  note: string;
  history: Msg[];
};

type CodeView = { repoId: string; path: string; content: string; start: number; end: number };

const handle = "w-1.5 bg-slate-200 hover:bg-indigo-300 transition-colors";

export function Workspace(p: WorkspaceProps) {
  const [code, setCode] = useState<CodeView | null>(
    p.chunk ? { repoId: p.chunk.repoId, path: p.chunk.path, content: p.chunk.content, start: p.chunk.start, end: p.chunk.end } : null,
  );
  const [tab, setTab] = useState<"explain" | "handouts" | "notes">("explain");
  const [pane, setPane] = useState<WorkspacePane>(initialPane(!!p.chunk));
  const wide = useIsWide();
  const uid = useId();
  const [selection, setSelection] = useState<{ text: string; start: number; end: number } | null>(null);
  const codeRef = useRef<HTMLDivElement>(null);

  // jump to a line/range in the code pane (on mobile this also switches to the Code tab)
  const reveal = useCallback((start: number, end: number) => {
    setCode((c) => (c ? { ...c, start, end } : c));
    setPane("code");
    requestAnimationFrame(() => scrollToLine(codeRef.current, start, true));
  }, []);

  useEffect(() => {
    if (code) scrollToLine(codeRef.current, code.start);
    // on first mount and when the layout switches (the code pane is re-mounted)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wide]);

  // active-time tracking: heartbeat only while visible and recently active (idle > 2 min excluded)
  useEffect(() => {
    if (p.preview) return;
    let last = Date.now();
    const bump = () => (last = Date.now());
    window.addEventListener("mousemove", bump);
    window.addEventListener("keydown", bump);
    window.addEventListener("scroll", bump, true);
    const t = setInterval(() => {
      if (document.visibilityState === "visible" && Date.now() - last < 120_000)
        fetch("/api/progress", { method: "POST", body: JSON.stringify({ assignmentId: p.assignmentId, itemId: p.itemId, type: "TIME", value: 30 }) });
    }, 30_000);
    return () => {
      clearInterval(t);
      window.removeEventListener("mousemove", bump);
      window.removeEventListener("keydown", bump);
      window.removeEventListener("scroll", bump, true);
    };
  }, [p.preview, p.assignmentId, p.itemId]);

  async function openCitation(c: Citation) {
    if (c.kind !== "code" || !c.repoId) return;
    if (code && code.repoId === c.repoId && code.path === c.path) return reveal(c.start, c.end);
    const r = await fetch(`/api/code?repoId=${c.repoId}&path=${encodeURIComponent(c.path)}`);
    if (!r.ok) return;
    const f = await r.json();
    setCode({ repoId: c.repoId, path: c.path, content: f.content, start: c.start, end: c.end });
    setPane("code");
    requestAnimationFrame(() => scrollToLine(codeRef.current, c.start));
  }

  function onMouseUp() {
    const sel = window.getSelection();
    const text = sel?.toString().trim();
    if (!sel || !text || !code) return setSelection(null);
    const lineOf = (n: Node | null) => Number((n instanceof Element ? n : n?.parentElement)?.closest("[data-line]")?.getAttribute("data-line")) || null;
    const a = lineOf(sel.anchorNode);
    const b = lineOf(sel.focusNode);
    if (a && b) setSelection({ text, start: Math.min(a, b), end: Math.max(a, b) });
  }

  // chat state lives here so code-pane actions can drive it
  const [msgs, setMsgs] = useState<Msg[]>(p.history);
  const [busy, setBusy] = useState(false);
  const [input, setInput] = useState("");
  // prefilled question for the inline "Ask my mentor" form; null = form closed
  const [mentorDraft, setMentorDraft] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const questionBefore = (id: string) => {
    const i = msgs.findIndex((x) => x.id === id);
    return msgs.slice(0, i).reverse().find((x) => x.role === "user")?.content ?? "";
  };
  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [msgs, busy]);

  async function ask(question: string, sel?: typeof selection) {
    if (!question.trim() || busy) return;
    setBusy(true);
    const userMsgId = `tmp${Date.now()}`;
    setMsgs((m) => [...m, { id: userMsgId, role: "user", content: question, citations: [], feedback: 0 }]);
    setInput("");
    const fail = (content: string) =>
      setMsgs((m) => [...m, { id: `err${Date.now()}`, role: "assistant", content, citations: [], feedback: 0, retry: { question, sel, userMsgId } }]);
    try {
      const r = await fetch("/api/chat", {
        method: "POST",
        body: JSON.stringify({ itemId: p.itemId, question, selection: sel && code ? { ...sel, path: code.path } : undefined }),
      });
      const d: { id?: string; answer?: string; citations?: Citation[]; error?: string } | null = await r.json().catch(() => null);
      if (!r.ok || !d?.answer) {
        fail(d?.error ?? "The assistant could not answer right now. Please try again.");
        return;
      }
      const answer = d.answer;
      setMsgs((m) => [...m, { id: d.id ?? `a${Date.now()}`, role: "assistant", content: answer, citations: d.citations ?? [], feedback: 0 }]);
    } catch {
      fail("Could not reach the assistant. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  function retry(m: Msg) {
    if (!m.retry || busy) return;
    const { question, sel, userMsgId } = m.retry;
    setMsgs((all) => all.filter((x) => x.id !== m.id && x.id !== userMsgId));
    ask(question, sel);
  }

  const starters = p.chunk
    ? [`What does ${p.item.title.split(",")[0]} do?`, "What are the edge cases here?", "Which other files depend on this?"]
    : ["Where can I find the coding conventions?"];

  const lines = code?.content.split("\n") ?? [];

  const codePane = (
          <div className="flex h-full flex-col">
            <div className="flex items-center justify-between border-b px-3 py-1.5 text-xs text-slate-600">
              <span className="truncate font-mono">{code ? `${code.path}:${code.start}-${code.end}` : "No code for this item"}</span>
            </div>
            {selection && (
              <div className="flex flex-wrap gap-2 border-b bg-indigo-50 px-3 py-1.5 text-xs">
                <span className="text-slate-600">Lines {selection.start}-{selection.end}:</span>
                {["Explain this", "Why is this here?", "What calls this?"].map((q) => (
                  <button key={q} className="text-indigo-700 underline" onClick={() => { setPane("ask"); ask(q, selection); }}>{q}</button>
                ))}
              </div>
            )}
            <div ref={codeRef} onMouseUp={onMouseUp} className="relative flex-1 overflow-auto bg-slate-50 py-2 font-mono text-xs leading-5 max-md:max-h-[70vh]">
              {lines.map((l, i) => {
                const n = i + 1;
                const hi = code && n >= code.start && n <= code.end;
                return (
                  <div key={n} data-line={n} className={`flex ${hi ? "bg-yellow-100" : ""}`}>
                    <span className="w-10 shrink-0 select-none pr-2 text-right text-slate-400">{n}</span>
                    <pre className="whitespace-pre pr-4">{l || " "}</pre>
                  </div>
                );
              })}
              {!code && <p className="p-4 text-slate-500">This item has no code. See the lesson.</p>}
            </div>
          </div>
  );

  const lessonPane = (
          <div className="flex h-full flex-col">
            <div className="flex gap-1 border-b px-2 pt-1 text-sm">
              {(["explain", "handouts", "notes"] as const).map((t) => (
                <button key={t} onClick={() => setTab(t)} className={`rounded-t px-3 py-1 ${tab === t ? "border-b-2 border-indigo-600 font-medium" : "text-slate-500"}`}>
                  {t === "explain" ? "Explanation" : t === "handouts" ? `Handouts (${p.handouts.length})` : "Notes"}
                </button>
              ))}
            </div>
            <div className="flex-1 space-y-4 overflow-auto p-4 text-sm">
              {tab === "explain" && <Explanation p={p} onJump={reveal} />}
              {tab === "handouts" && <Handouts p={p} />}
              {tab === "notes" && <Notes p={p} />}
            </div>
          </div>
  );

  const chatPane = (
          <div className="flex h-full flex-col">
            <div className="border-b px-3 py-1.5 text-sm font-medium">AI assistant <span className="text-xs font-normal text-slate-500">· answers from your codebase</span></div>
            <div className="flex-1 space-y-3 overflow-auto p-3 text-sm">
              {msgs.length === 0 && (
                <div className="space-y-1">
                  <p className="text-xs text-slate-500">Try asking:</p>
                  {starters.map((s) => (
                    <button key={s} onClick={() => ask(s)} className="block rounded border px-2 py-1 text-left text-xs hover:bg-slate-50">{s}</button>
                  ))}
                </div>
              )}
              {msgs.map((m) => (
                <div key={m.id} className={m.role === "user" ? "text-right" : ""}>
                  <div className={`inline-block max-w-full whitespace-pre-wrap rounded-lg px-3 py-2 text-left ${m.role === "user" ? "bg-indigo-600 text-white" : "bg-slate-100"}`}>{m.content}</div>
                  {m.citations.length > 0 && (
                    <div className="mt-1 flex flex-wrap gap-1">
                      {m.citations.map((c) => (
                        <button key={c.n} onClick={() => openCitation(c)} className="rounded border px-1.5 py-0.5 text-xs text-indigo-700 hover:bg-indigo-50" title={c.commit ? `${c.title} · analysed at commit ${c.commit}` : c.title}>
                          [{c.n}] {c.path.split("/").pop()}{c.kind === "code" ? `:${c.start}` : ""}
                          {c.commit && <span className="font-mono text-slate-500"> @ {c.commit}</span>}
                        </button>
                      ))}
                    </div>
                  )}
                  {m.retry && (
                    <div className="mt-1 text-xs">
                      <button disabled={busy} onClick={() => retry(m)} className="text-indigo-700 underline disabled:opacity-50">Try again</button>
                    </div>
                  )}
                  {m.role === "assistant" && !m.id.startsWith("tmp") && !m.retry && (
                    <div className="mt-1 flex gap-2 text-xs text-slate-400">
                      {[1, -1].map((v) => (
                        <button key={v} type="button" aria-label={v === 1 ? "Mark answer helpful" : "Mark answer not helpful"} aria-pressed={m.feedback === v}
                          className={`rounded p-1 hover:text-slate-700 ${m.feedback === v ? "text-indigo-700" : ""}`} onClick={() => {
                          fetch("/api/chat", { method: "POST", body: JSON.stringify({ action: "feedback", id: m.id, value: v }) });
                          setMsgs((all) => all.map((x) => (x.id === m.id ? { ...x, feedback: v } : x)));
                        }}>{v === 1 ? <ThumbsUp className="h-3.5 w-3.5" aria-hidden /> : <ThumbsDown className="h-3.5 w-3.5" aria-hidden />}</button>
                      ))}
                      {!p.preview && (
                        <button className="ml-auto text-slate-500 underline hover:text-slate-900" onClick={() => setMentorDraft(questionBefore(m.id))}>Ask my mentor</button>
                      )}
                    </div>
                  )}
                </div>
              ))}
              {busy && <div className="text-xs text-slate-500">Thinking…</div>}
              <div ref={endRef} />
            </div>
            <form className="flex gap-2 border-t bg-white p-2 max-md:sticky max-md:bottom-0" onSubmit={(e) => { e.preventDefault(); ask(input); }}>
              <label htmlFor={`${uid}-chat`} className="sr-only">Ask the assistant about this code</label>
              <input id={`${uid}-chat`} value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask about this code…" className="min-w-0 flex-1 rounded border px-2 py-1.5 text-sm" />
              <button disabled={busy} className="rounded bg-indigo-600 px-3 text-sm text-white disabled:opacity-50">Ask</button>
            </form>
            {!p.preview && (mentorDraft === null ? (
              <div className="px-2 pb-2 text-xs">
                <button className="text-slate-500 underline hover:text-slate-900" onClick={() => setMentorDraft(input || [...msgs].reverse().find((x) => x.role === "user")?.content || "")}>
                  Ask my mentor
                </button>
              </div>
            ) : (
              <AskMentorForm key={mentorDraft} assignmentId={p.assignmentId} itemId={p.itemId} initial={mentorDraft} onClose={() => setMentorDraft(null)} />
            ))}
          </div>
  );

  // Below md: one column, one pane at a time. Inactive panes stay mounted (hidden) so chat, notes and
  // code scroll position survive tab switches.
  if (!wide) {
    const panes: Record<WorkspacePane, ReactNode> = { code: codePane, lesson: lessonPane, ask: chatPane };
    return (
      <div className="rounded-lg border bg-white">
        <PaneTabs idBase={uid} active={pane} onChange={setPane} />
        {WORKSPACE_PANES.map((t) => (
          <div key={t.id} role="tabpanel" id={`${uid}-${t.id}-panel`} aria-labelledby={`${uid}-${t.id}-tab`} hidden={pane !== t.id}
            tabIndex={0} className="focus-visible:outline-2 focus-visible:outline-slate-900">
            {panes[t.id]}
          </div>
        ))}
      </div>
    );
  }

  return (
    <div className="h-[calc(100vh-110px)] rounded-lg border bg-white">
      <PanelGroup direction="horizontal" autoSaveId="brainwhite-workspace-v1">
        {/* LEFT: code */}
        <Panel defaultSize={38} minSize={15} collapsible>{codePane}</Panel>
        <PanelResizeHandle className={handle} />
        {/* MIDDLE */}
        <Panel defaultSize={34} minSize={20} collapsible>{lessonPane}</Panel>
        <PanelResizeHandle className={handle} />
        {/* RIGHT: chat */}
        <Panel defaultSize={28} minSize={18} collapsible>{chatPane}</Panel>
      </PanelGroup>
    </div>
  );
}

const MD_QUERY = "(min-width: 768px)"; // Tailwind md
function subscribeWide(onChange: () => void) {
  const m = window.matchMedia(MD_QUERY);
  m.addEventListener("change", onChange);
  return () => m.removeEventListener("change", onChange);
}
// false during SSR and hydration (mobile-first markup), then the real viewport value
function useIsWide() {
  return useSyncExternalStore(subscribeWide, () => window.matchMedia(MD_QUERY).matches, () => false);
}

function PaneTabs({ idBase, active, onChange }: { idBase: string; active: WorkspacePane; onChange: (p: WorkspacePane) => void }) {
  const ref = useRef<HTMLDivElement>(null);
  function onKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    const next = paneForKey(active, e.key);
    if (!next) return;
    e.preventDefault();
    onChange(next);
    ref.current?.querySelector<HTMLButtonElement>(`[data-pane="${next}"]`)?.focus();
  }
  return (
    <div ref={ref} role="tablist" aria-label="Lesson workspace" onKeyDown={onKeyDown} className="grid grid-cols-3 border-b text-sm">
      {WORKSPACE_PANES.map((t) => {
        const selected = t.id === active;
        return (
          <button key={t.id} type="button" role="tab" data-pane={t.id} id={`${idBase}-${t.id}-tab`} aria-controls={`${idBase}-${t.id}-panel`}
            aria-selected={selected} tabIndex={selected ? 0 : -1} onClick={() => onChange(t.id)}
            className={`-mb-px border-b-2 px-3 py-2.5 focus-visible:outline-2 focus-visible:outline-slate-900 ${selected ? "border-slate-900 font-medium text-slate-950" : "border-transparent text-slate-500"}`}>
            {t.label}
          </button>
        );
      })}
    </div>
  );
}

function AskMentorForm({ assignmentId, itemId, initial, onClose }: { assignmentId: string; itemId: string; initial: string; onClose: () => void }) {
  const [text, setText] = useState(initial);
  const [pending, start] = useTransition();
  const [result, setResult] = useState<{ sent?: string; error?: string } | null>(null);
  function submit(e: FormEvent) {
    e.preventDefault();
    if (!text.trim() || pending) return;
    start(async () => {
      try {
        const r = await askMentor({ assignmentId, itemId, question: text });
        setResult(r.ok ? { sent: r.mentorName } : { error: r.error });
      } catch {
        setResult({ error: "Could not send your question. Check your connection and try again." });
      }
    });
  }
  if (result?.sent)
    return (
      <div className="flex items-center justify-between gap-2 border-t px-2 py-2 text-xs text-slate-700">
        <span>Sent to {result.sent}. They will see your question and a link to this lesson.</span>
        <button className="text-slate-500 underline" onClick={onClose}>Close</button>
      </div>
    );
  return (
    <form onSubmit={submit} className="space-y-1.5 border-t p-2 text-xs">
      <label htmlFor="ask-mentor" className="block text-slate-700">Ask my mentor</label>
      <textarea id="ask-mentor" value={text} onChange={(e) => setText(e.target.value)} maxLength={2000} rows={3}
        placeholder="What do you need help with?" className="w-full rounded border px-2 py-1.5 text-sm" />
      {result?.error && <p className="text-slate-700">{result.error}</p>}
      <div className="flex gap-3">
        <button disabled={pending || !text.trim()} className="rounded bg-slate-900 px-3 py-1 text-white disabled:opacity-50">{pending ? "Sending…" : "Send to mentor"}</button>
        <button type="button" className="text-slate-500 underline" onClick={onClose}>Cancel</button>
      </div>
    </form>
  );
}

function Explanation({ p, onJump }: { p: WorkspaceProps; onJump: (s: number, e: number) => void }) {
  const c = p.chunk;
  if (!c)
    return (
      <div>
        <h2 className="mb-2 text-base font-semibold">{p.item.title}</h2>
        <div className="whitespace-pre-wrap">{p.item.body || "No content."}</div>
      </div>
    );
  return (
    <>
      {c.status === "UPDATED" && <p className="rounded bg-amber-50 p-2 text-xs text-amber-800">This code changed since the path was created.</p>}
      {c.docs.length > 0 && (
        <section>
          <h3 className="mb-1 font-semibold">From company docs</h3>
          {c.docs.map((d) => (
            <div key={d.path} className="mb-2 rounded border-l-4 border-green-500 bg-green-50 p-2">
              <div className="text-xs text-slate-500">{d.path}</div>
              <div className="whitespace-pre-wrap text-xs">{d.text}</div>
            </div>
          ))}
        </section>
      )}
      <section>
        <h3 className="mb-1 font-semibold">Overview <span className="ml-1 rounded bg-slate-100 px-1.5 text-xs font-normal text-slate-500">AI-generated · {c.difficulty.toLowerCase()}</span></h3>
        <p>{c.summary}</p>
      </section>
      <section>
        <h3 className="mb-1 font-semibold">How it fits</h3>
        <p className="mb-1"><b>{c.moduleName}</b>: {c.moduleSummary}</p>
        {c.moduleDeps.length > 0 && <p className="text-xs text-slate-600">Module depends on: {c.moduleDeps.join(", ")}</p>}
        {c.deps.length > 0 && <p className="text-xs text-slate-600">This file imports: {c.deps.join(", ")}</p>}
        {c.dependents.length > 0 && <p className="text-xs text-slate-600">Imported by: {c.dependents.join(", ")}</p>}
      </section>
      {c.symbols.length > 0 && (
        <section>
          <h3 className="mb-1 font-semibold">Breakdown</h3>
          <ul className="space-y-2">
            {c.symbols.map((s) => (
              <li key={`${s.name}${s.line}`}>
                <button className="font-mono text-indigo-700 underline" onClick={() => onJump(s.line, s.line)}>{s.name}</button>
                <span className="ml-2 text-xs text-slate-500">{s.kind} · line {s.line}</span>
                <div className="font-mono text-xs text-slate-600">{s.signature}</div>
                {s.doc && <div className="text-xs">{s.doc}</div>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}

function Handouts({ p }: { p: WorkspaceProps }) {
  const [open, setOpen] = useState<string | null>(p.handouts[0]?.id ?? null);
  if (!p.handouts.length) return <p className="text-slate-500">No handouts for this item.</p>;
  const cur = p.handouts.find((h) => h.id === open);
  return (
    <div className="flex h-full flex-col gap-2">
      <ul className="space-y-1">
        {p.handouts.map((h) => (
          <li key={h.id}>
            <button className="text-indigo-700 underline" onClick={() => setOpen(h.id)}>{h.filename}</button>
            {h.mustRead && <span className="ml-2 rounded bg-red-100 px-1.5 text-xs text-red-800">must read</span>}
            <a className="ml-2 text-xs text-slate-500 underline" href={`/api/handouts/${h.id}`} download>download</a>
          </li>
        ))}
      </ul>
      {cur && (cur.mime === "application/pdf" || cur.mime.startsWith("image/") || cur.mime.startsWith("text/")) ? (
        <iframe key={cur.id} src={`/api/handouts/${cur.id}`} className="min-h-[420px] w-full flex-1 rounded border" />
      ) : (
        cur && <p className="text-xs text-slate-500">Preview isn&apos;t available for this file type. Use download.</p>
      )}
    </div>
  );
}

function Notes({ p }: { p: WorkspaceProps }) {
  const [v, setV] = useState(p.note);
  const [saved, setSaved] = useState(true);
  const t = useRef<ReturnType<typeof setTimeout> | null>(null);
  return (
    <div>
      <textarea
        value={v}
        onChange={(e) => {
          setV(e.target.value);
          setSaved(false);
          if (t.current) clearTimeout(t.current);
          t.current = setTimeout(async () => {
            await fetch("/api/progress", { method: "POST", body: JSON.stringify({ assignmentId: p.assignmentId, itemId: p.itemId, type: "NOTE", body: e.target.value }) });
            setSaved(true);
          }, 700);
        }}
        placeholder="Private notes (markdown). Autosaved."
        className="h-72 w-full rounded border p-2 text-sm"
        disabled={p.preview}
      />
      <p className="text-xs text-slate-500">{saved ? "Saved" : "Saving…"} · only you can see these.</p>
    </div>
  );
}
