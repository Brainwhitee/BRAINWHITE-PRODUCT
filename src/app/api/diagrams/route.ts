import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { getUser } from "@/lib/auth";
import { callAi, isAiConfigured, type ChatMessage } from "@/lib/ai";
import { readJson, rejectOversizedBody } from "@/lib/public-form";
import { rateLimitDb } from "@/lib/rate-limit";
import { logServerError } from "@/lib/safe-error";

// Mermaid diagram types supported
const DIAGRAM_TYPES = [
  "flowchart",
  "sequence",
  "class",
  "state",
  "er",
  "journey",
  "gantt",
  "pie",
  "architecture",
  "system",
] as const;
export type DiagramType = (typeof DIAGRAM_TYPES)[number];

// orgId/userId always come from the session, never from the body.
const diagramSchema = z.object({
  description: z.string().trim().min(1).max(2000),
  type: z.enum(DIAGRAM_TYPES).default("flowchart"),
});

const RATE_LIMIT_PER_USER = 20;
const RATE_LIMIT_WINDOW_MS = 60 * 60 * 1000;

const DIAGRAM_SYSTEM_PROMPT = `You are an expert diagram designer. Generate Mermaid.js diagram code based on the description and type provided.

Return ONLY valid JSON with this structure:
{
  "title": "Diagram Title",
  "type": "flowchart",
  "code": "graph TD; A[Start] --> B[Process]; B --> C[End]",
  "description": "Brief description of what the diagram shows"
}

Rules:
- Output ONLY valid JSON, no markdown fences, no extra text
- Use valid Mermaid.js syntax for the specified diagram type
- Keep diagrams clean and readable
- Use meaningful node labels
- For flowchart: use graph TD or graph LR
- For sequence: use sequenceDiagram
- For class: use classDiagram
- For state: use stateDiagram-v2
- For er: use erDiagram
- For journey: use journey
- For gantt: use gantt
- For pie: use pie
- For architecture: use graph TD with subgraphs
- For system: use graph TD with system boundaries

Available diagram types: flowchart, sequence, class, state, er, journey, gantt, pie, architecture, system`;

export async function POST(req: NextRequest) {
  const user = await getUser();
  if (!user) return NextResponse.json({ error: "Not authenticated" }, { status: 401 });

  const tooLarge = rejectOversizedBody(req);
  if (tooLarge) return tooLarge;

  const parsedBody = diagramSchema.safeParse(await readJson(req));
  if (!parsedBody.success) {
    return NextResponse.json(
      { error: "Describe the diagram in 1 to 2000 characters and choose a supported type." },
      { status: 400 }
    );
  }
  const body = parsedBody.data;

  const limit = await rateLimitDb(`diagrams:user:${user.id}`, RATE_LIMIT_PER_USER, RATE_LIMIT_WINDOW_MS);
  if (!limit.ok) {
    return NextResponse.json(
      { error: "Too many diagram requests. Please try again later." },
      { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
    );
  }

  if (!isAiConfigured()) {
    return NextResponse.json({ error: "Diagram generation is not available right now." }, { status: 503 });
  }

  try {
    const messages: ChatMessage[] = [
      { role: "system", content: DIAGRAM_SYSTEM_PROMPT },
      {
        role: "user",
        content: JSON.stringify({
          description: body.description,
          type: body.type,
        }),
      },
    ];

    const result = await callAi({
      task: "summary",
      messages,
      maxTokens: 2000,
      temperature: 0.3,
    }, { orgId: user.orgId, userId: user.id, usageTask: "diagram" });

    if (!result.text) throw new Error("Empty AI response");

    let parsed: { title?: string; code?: string; description?: string };
    try {
      parsed = JSON.parse(result.text);
    } catch {
      const match = result.text.match(/\{[\s\S]*\}/);
      if (!match) throw new Error("Invalid AI response format");
      parsed = JSON.parse(match[0]);
    }

    const diagram = {
      id: `diagram_${Date.now()}`,
      title: parsed.title || "Diagram",
      type: body.type,
      code: parsed.code || "",
      description: parsed.description || body.description,
      orgId: user.orgId,
      userId: user.id,
      createdAt: new Date(),
    };

    return NextResponse.json({ diagram });
  } catch (err: unknown) {
    logServerError("diagrams", err);
    return NextResponse.json(
      { error: "The diagram could not be generated. Please try again." },
      { status: 502 }
    );
  }
}