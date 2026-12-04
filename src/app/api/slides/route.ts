import { NextResponse } from "next/server";
import { z } from "zod";
import { isAiConfigured } from "@/lib/ai";
import { audit } from "@/lib/audit";
import { generateSlides, getSlideDecks, AUDIENCES, SlidesError } from "@/lib/domain/slides";
import { rateLimitDb } from "@/lib/rate-limit";
import { logServerError } from "@/lib/safe-error";
import { authorizeSlides, parseSlidesBody } from "@/lib/slides-api";

const GENERATIONS_PER_HOUR = 20;

const generateSchema = z.object({
  topic: z.string().trim().min(3).max(200),
  audience: z.enum(AUDIENCES).default("engineers"),
  slideCount: z.number().int().min(3).max(15).default(7),
  includeDiagrams: z.boolean().default(true),
  includeCode: z.boolean().default(true),
});

function serverError(tag: string, err: unknown) {
  logServerError(tag, err);
  return NextResponse.json({ error: "Something went wrong. Please try again." }, { status: 500 });
}

export async function GET() {
  try {
    const auth = await authorizeSlides("codebase:view");
    if ("response" in auth) return auth.response;
    const decks = await getSlideDecks(auth.user.orgId);
    return NextResponse.json({ decks, aiConfigured: isAiConfigured() });
  } catch (err) {
    return serverError("slides/list", err);
  }
}

export async function POST(req: Request) {
  try {
    const auth = await authorizeSlides("codebase:view");
    if ("response" in auth) return auth.response;
    const { user } = auth;

    const body = await parseSlidesBody(req, generateSchema);
    if ("response" in body) return body.response;

    if (!isAiConfigured()) {
      return NextResponse.json({ error: "Slide generation is not configured. Ask an administrator to set up an AI provider." }, { status: 503 });
    }

    const limit = await rateLimitDb(`slides:user:${user.id}`, GENERATIONS_PER_HOUR, 60 * 60 * 1000);
    if (!limit.ok) {
      return NextResponse.json(
        { error: "Too many slide generations. Please try again later." },
        { status: 429, headers: { "Retry-After": String(limit.retryAfterSeconds) } }
      );
    }

    try {
      const deck = await generateSlides({ ...body.data, orgId: user.orgId, userId: user.id });
      await audit(user.orgId, user.id, "slides.generated", deck.id);
      return NextResponse.json({ deck });
    } catch (err) {
      if (err instanceof SlidesError && err.reason === "not_configured") {
        return NextResponse.json({ error: "Slide generation is not configured. Ask an administrator to set up an AI provider." }, { status: 503 });
      }
      if (err instanceof SlidesError) {
        return NextResponse.json({ error: "We could not generate the slides. Nothing was saved. Please try again." }, { status: 502 });
      }
      return serverError("slides/generate", err);
    }
  } catch (err) {
    return serverError("slides", err);
  }
}