// Slides module: generates slide decks from a topic using the configured AI provider.
// There is no canned fallback deck: when AI is not configured or generation fails, callers get an error.
// Supports Mermaid diagrams, code slides, and content slides.

import { z } from "zod";
import { callAi, isAiConfigured, type ChatMessage } from "@/lib/ai";
import { db } from "@/lib/db";

export const SLIDE_TYPES = ["title", "content", "diagram", "code", "quote", "two-column"] as const;
export type SlideType = (typeof SLIDE_TYPES)[number];

export type Slide = {
  id: string;
  type: SlideType;
  title: string;
  content: string;
  speakerNotes?: string;
  diagramCode?: string; // Mermaid syntax
  codeSnippet?: string;
  codeLanguage?: string;
  order: number;
};

export type SlideDeck = {
  id: string;
  title: string;
  description: string;
  slides: Slide[];
  createdAt: Date;
  updatedAt: Date;
  orgId: string;
  userId: string;
};

export const AUDIENCES = ["engineers", "managers", "executives", "mixed"] as const;

export type GenerateSlidesInput = {
  topic: string;
  audience: (typeof AUDIENCES)[number];
  slideCount?: number;
  includeDiagrams?: boolean;
  includeCode?: boolean;
  orgId: string;
  userId: string;
};

export type SlidesFailureReason = "not_configured" | "generation_failed";

export class SlidesError extends Error {
  constructor(public readonly reason: SlidesFailureReason, message: string) {
    super(message);
    this.name = "SlidesError";
  }
}

// Shape of a slide as stored and as accepted from the editor (PATCH).
export const slideSchema = z.object({
  id: z.string().min(1).max(100),
  type: z.enum(SLIDE_TYPES),
  title: z.string().max(300),
  content: z.string().max(8000),
  speakerNotes: z.string().max(4000).optional(),
  diagramCode: z.string().max(8000).optional(),
  codeSnippet: z.string().max(8000).optional(),
  codeLanguage: z.string().max(40).optional(),
  order: z.number().int().min(0).max(1000),
});

// Lenient schema for model output: unknown types become "content", missing text becomes empty.
const generatedSlideSchema = z.object({
  type: z.string().optional(),
  title: z.string().optional(),
  content: z.string().optional(),
  speakerNotes: z.string().optional(),
  diagramCode: z.string().optional(),
  codeSnippet: z.string().optional(),
  codeLanguage: z.string().optional(),
  order: z.number().int().optional(),
});
const generatedDeckSchema = z.object({
  title: z.string().optional(),
  description: z.string().optional(),
  slides: z.array(generatedSlideSchema).min(1).max(40),
});

const SYSTEM_PROMPT = `You are an expert presentation designer. Create a professional slide deck based on the topic provided.
Return a JSON object with the following structure:
{
  "title": "Presentation Title",
  "description": "Brief description of the presentation",
  "slides": [
    {
      "type": "title",
      "title": "Main title",
      "content": "Subtitle or presenter name",
      "order": 1
    },
    {
      "type": "content",
      "title": "Section title",
      "content": "Bullet points or content separated by newlines",
      "speakerNotes": "Notes for the presenter",
      "order": 2
    },
    {
      "type": "diagram",
      "title": "Diagram title",
      "content": "Description of what the diagram shows",
      "diagramCode": "graph TD; A-->B; B-->C;",
      "order": 3
    },
    {
      "type": "code",
      "title": "Code example",
      "content": "Description of the code",
      "codeSnippet": "const x = 1;",
      "codeLanguage": "typescript",
      "order": 4
    }
  ]
}

Rules:
- Title slide must be first
- Include a mix of content, diagram, and code slides
- For diagram type, include valid Mermaid.js syntax in diagramCode
- For code type, include codeSnippet and codeLanguage
- Each slide needs a unique order number starting from 1
- Be concise but informative
- Output ONLY valid JSON, no markdown fences, no extra text`;

function parseModelJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    const match = text.match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) : undefined;
  }
}

function toSlideType(value: string | undefined): SlideType {
  return (SLIDE_TYPES as readonly string[]).includes(value ?? "") ? (value as SlideType) : "content";
}

// Generates and stores a deck. Throws SlidesError("not_configured") without an AI key and
// SlidesError("generation_failed") when the provider or its output is unusable. Nothing is stored then.
export async function generateSlides(input: GenerateSlidesInput): Promise<SlideDeck> {
  if (!isAiConfigured()) throw new SlidesError("not_configured", "Slide generation is not configured.");

  let parsed: z.infer<typeof generatedDeckSchema>;
  try {
    const messages: ChatMessage[] = [
      { role: "system", content: SYSTEM_PROMPT },
      {
        role: "user",
        content: JSON.stringify({
          topic: input.topic,
          audience: input.audience,
          slideCount: input.slideCount ?? 7,
          includeDiagrams: input.includeDiagrams ?? true,
          includeCode: input.includeCode ?? true,
        }),
      },
    ];
    const result = await callAi(
      { task: "summary", messages, maxTokens: 3500, temperature: 0.3, timeoutMs: 35000 },
      { orgId: input.orgId, userId: input.userId, usageTask: "slides" }
    );
    if (!result.text) throw new Error("empty AI response");
    parsed = generatedDeckSchema.parse(parseModelJson(result.text));
  } catch (err) {
    console.error("[generateSlides] generation failed:", err instanceof Error ? err.message : "unknown error");
    throw new SlidesError("generation_failed", "Slide generation failed.");
  }

  const now = Date.now();
  const slides: Slide[] = parsed.slides.map((s, i) => ({
    id: `slide_${now}_${i}`,
    type: toSlideType(s.type),
    title: (s.title || `Slide ${i + 1}`).slice(0, 300),
    content: (s.content ?? "").slice(0, 8000),
    speakerNotes: s.speakerNotes?.slice(0, 4000),
    diagramCode: s.diagramCode?.slice(0, 8000),
    codeSnippet: s.codeSnippet?.slice(0, 8000),
    codeLanguage: s.codeLanguage?.slice(0, 40),
    order: s.order ?? i + 1,
  }));

  const row = await db.slideDeck.create({
    data: {
      title: (parsed.title || input.topic).slice(0, 300),
      description: (parsed.description || `A presentation about ${input.topic}`).slice(0, 2000),
      orgId: input.orgId,
      userId: input.userId,
      slides: JSON.stringify(slides),
    },
  });
  return toDeck(row);
}

type DeckRow = { id: string; title: string; description: string; slides: string; createdAt: Date; updatedAt: Date; orgId: string; userId: string };

function toDeck(d: DeckRow): SlideDeck {
  return {
    id: d.id,
    title: d.title,
    description: d.description,
    slides: JSON.parse(d.slides || "[]"),
    createdAt: d.createdAt,
    updatedAt: d.updatedAt,
    orgId: d.orgId,
    userId: d.userId,
  };
}

export async function getSlideDecks(orgId: string): Promise<SlideDeck[]> {
  const decks = await db.slideDeck.findMany({ where: { orgId }, orderBy: { updatedAt: "desc" }, take: 200 });
  return decks.map(toDeck);
}

// orgId is required: a deck is only ever readable inside its own organisation.
export async function getSlideDeck(id: string, orgId: string): Promise<SlideDeck | null> {
  const d = await db.slideDeck.findFirst({ where: { id, orgId } });
  return d ? toDeck(d) : null;
}

export type SlideDeckUpdate = { title?: string; description?: string; slides?: Slide[] };

// Returns false when no deck with this id exists in the organisation.
export async function updateSlideDeck(id: string, orgId: string, updates: SlideDeckUpdate): Promise<boolean> {
  const data: { title?: string; description?: string; slides?: string } = {};
  if (updates.title !== undefined) data.title = updates.title;
  if (updates.description !== undefined) data.description = updates.description;
  if (updates.slides !== undefined) data.slides = JSON.stringify(updates.slides);
  const r = await db.slideDeck.updateMany({ where: { id, orgId }, data });
  return r.count > 0;
}

// Returns false when no deck with this id exists in the organisation.
export async function deleteSlideDeck(id: string, orgId: string): Promise<boolean> {
  const r = await db.slideDeck.deleteMany({ where: { id, orgId } });
  return r.count > 0;
}
