import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { rateLimitDb } from "@/lib/rate-limit";
import { readJsonBody } from "@/lib/public-form";
import { db } from "@/lib/db";
import { retrieve } from "@/lib/domain/retrieve";
import { callAi, isAiConfigured, type ChatMessage } from "@/lib/ai";
import { enforceShape, fallbackAnswer, systemPrompt } from "@/lib/domain/chat-prompt";

async function askAi(question: string, level: string, context: string, history: { role: string; content: string }[]) {
  const messages: ChatMessage[] = [
    { role: "system", content: systemPrompt(level) },
    ...history.slice(-6).map((h) => ({
      role: (h.role === "assistant" ? "assistant" : "user") as "assistant" | "user",
      content: h.content,
    })),
    { role: "user", content: `Context:\n${context}\n\nQuestion: ${question}` },
  ];

  const { text } = await callAi({
    task: "chat",
    messages,
    maxTokens: 750,
    temperature: 0.2,
  });

  return text;
}

const feedbackSchema = z.object({
  action: z.literal("feedback"),
  id: z.string().min(1).max(64),
  value: z.union([z.literal(1), z.literal(-1)]),
});

const askSchema = z.object({
  itemId: z.string().min(1).max(64),
  question: z.string().trim().min(1).max(2000),
  selection: z
    .object({
      path: z.string().min(1).max(500),
      start: z.number().int().min(1),
      end: z.number().int().min(1),
      text: z.string().max(20_000),
    })
    .optional(),
});

const CHAT_LIMIT = 30;
const CHAT_WINDOW_MS = 10 * 60 * 1000;
// Covers the largest valid question/selection while bounding memory before JSON.parse.
const CHAT_MAX_BODY_BYTES = 64 * 1024;

type CitationOut = { n: number; kind: string; repoId?: string; path: string; start: number; end: number; title: string; commit?: string };

// Stamp code citations with the short sha of the commit the repository was last analysed at, so line
// numbers can be read against the right version. Stored with the message, so history keeps the sha it was answered from.
async function withCommits(orgId: string, citations: CitationOut[]): Promise<CitationOut[]> {
  const repoIds = [...new Set(citations.map((c) => c.repoId).filter((id): id is string => Boolean(id)))];
  if (!repoIds.length) return citations;
  const repos = await db.repository.findMany({ where: { orgId, id: { in: repoIds } }, select: { id: true, lastSyncedSha: true } });
  const sha = new Map(repos.map((r) => [r.id, r.lastSyncedSha?.slice(0, 7)]));
  return citations.map((c) => {
    const commit = c.kind === "code" && c.repoId ? sha.get(c.repoId) : undefined;
    return commit ? { ...c, commit } : c;
  });
}

export async function POST(req: NextRequest) {
  const me = await getUser();
  if (!me) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await readJsonBody(req, CHAT_MAX_BODY_BYTES);
  if (!body.ok) {
    return NextResponse.json({ error: body.error }, { status: body.status });
  }

  if (typeof body.data === "object" && body.data !== null && "action" in body.data) {
    const fb = feedbackSchema.safeParse(body.data);
    if (!fb.success) return NextResponse.json({ error: "Invalid feedback." }, { status: 400 });
    await db.chatMessage.updateMany({ where: { id: fb.data.id, userId: me.id }, data: { feedback: fb.data.value } });
    return NextResponse.json({ ok: true });
  }

  const parsed = askSchema.safeParse(body.data);
  if (!parsed.success) {
    return NextResponse.json({ error: "Please enter a question of up to 2000 characters." }, { status: 400 });
  }
  const { itemId, question, selection: sel } = parsed.data;

  const limited = await rateLimitDb(`chat:user:${me.id}`, CHAT_LIMIT, CHAT_WINDOW_MS);
  if (!limited.ok) {
    return NextResponse.json(
      { error: "You have asked a lot of questions in a short time. Please wait a few minutes and try again." },
      { status: 429, headers: { "Retry-After": String(limited.retryAfterSeconds) } }
    );
  }

  // Candidates may only open items on a path they are actively assigned to. Staff keep
  // the existing org-wide preview behaviour.
  const item = await db.pathItem.findFirst({
    where: {
      id: itemId,
      section: {
        path: {
          orgId: me.orgId,
          ...(me.role === "CANDIDATE"
            ? { assignments: { some: { userId: me.id, orgId: me.orgId, status: "ACTIVE" } } }
            : {}),
        },
      },
    },
    include: { section: { select: { pathId: true } } },
  });
  if (!item) return NextResponse.json({ error: "This learning item was not found." }, { status: 404 });
  const selection = sel ? `\nSelected code (${sel.path}:${sel.start}-${sel.end}):\n${sel.text.slice(0, 1500)}` : "";

  const snippets = await retrieve(
    me.orgId,
    question + " " + (sel?.text ?? "").slice(0, 200),
    {
      currentChunkId: item.refId,
      // Candidates retrieve code/handouts only through their ACTIVE assignment's path.
      // Staff keep the org-wide preview.
      ...(me.role === "CANDIDATE"
        ? {
            pathScope: { userId: me.id, pathId: item.section.pathId },
            handoutPathIds: [item.section.pathId],
          }
        : {}),
    }
  );
  await db.chatMessage.create({ data: { userId: me.id, itemId: item.id, role: "user", content: question } });

  const context = snippets.map((s) => `[${s.n}] ${s.path}:${s.start}-${s.end} (${s.title})\n${s.text}`).join("\n\n") + selection;
  const history = (await db.chatMessage.findMany({ where: { userId: me.id, itemId: item.id }, orderBy: { ts: "desc" }, take: 8 }))
    .reverse().slice(0, -1).map((m) => ({ role: m.role, content: m.content }));

  let answer: string | null = null;
  if (isAiConfigured() && snippets.length) {
    try {
      answer = await askAi(question, me.experienceLevel, context, history);
    } catch (err) {
      // The user gets the retrieval-only fallback below; log the error class only.
      console.error(`[chat] AI answer failed: ${err instanceof Error ? err.name : "unknown"}`);
      answer = null;
    }
    if (answer) answer = enforceShape(answer, snippets, me.experienceLevel);
  }
  if (!answer) answer = fallbackAnswer(snippets, isAiConfigured(), me.experienceLevel);

  const citations = await withCommits(
    me.orgId,
    snippets.map((s) => ({ n: s.n, kind: s.kind, repoId: s.repoId, path: s.path, start: s.start, end: s.end, title: s.title }))
  );
  const msg = await db.chatMessage.create({
    data: { userId: me.id, itemId: item.id, role: "assistant", content: answer, citations: JSON.stringify(citations) },
  });
  return NextResponse.json({ id: msg.id, answer, citations });
}