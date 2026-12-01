import { NextResponse } from "next/server";
import { Resend } from "resend";
import { demoRequestRecipient, isEmailConfigured } from "@/lib/config";
import { demoRequestHtml, demoRequestSchema, demoRequestSubject } from "@/lib/demo-request";
import { enforceIpRateLimit, readJson, rejectOversizedBody } from "@/lib/public-form";

const WINDOW_MS = 60 * 60 * 1000;
const MAX_REQUESTS_PER_WINDOW = 5;

export async function POST(req: Request) {
  const limited = await enforceIpRateLimit(req, "book-demo", MAX_REQUESTS_PER_WINDOW, WINDOW_MS);
  if (limited) return limited;
  const tooLarge = rejectOversizedBody(req);
  if (tooLarge) return tooLarge;

  const parsed = demoRequestSchema.safeParse(await readJson(req));
  if (!parsed.success) {
    return NextResponse.json(
      { error: "Please provide a valid name, work email and company." },
      { status: 400 }
    );
  }

  const recipient = demoRequestRecipient();
  if (!isEmailConfigured() || !recipient) {
    return NextResponse.json(
      { error: "Demo requests are not available right now because email is not configured." },
      { status: 503 }
    );
  }

  try {
    const resend = new Resend(process.env.RESEND_API_KEY);
    const { error } = await resend.emails.send({
      from: process.env.FROM_EMAIL || "BrainWhite <onboarding@brainwhite.com>",
      to: recipient,
      replyTo: parsed.data.email,
      subject: demoRequestSubject(parsed.data),
      html: demoRequestHtml(parsed.data),
    });
    if (error) throw new Error(error.message);
  } catch (err) {
    console.error("[book-demo] email send failed:", err instanceof Error ? err.message : "unknown error");
    return NextResponse.json(
      { error: "We could not send your request. Please try again later." },
      { status: 502 }
    );
  }

  return NextResponse.json({ success: true });
}
