import { NextRequest, NextResponse } from "next/server";
import { logServerError } from "@/lib/safe-error";
import { requestResetTx } from "@/lib/domain/auth";
import { rateLimitDb } from "@/lib/rate-limit";
import { headers } from "next/headers";
import { z } from "zod";

async function clientIp(): Promise<string> {
  try {
    const h = await headers();
    const forwarded = h.get("x-forwarded-for") ?? h.get("x-real-ip");
    return (forwarded ?? "unknown").split(",")[0].trim();
  } catch {
    return "unknown";
  }
}

export async function POST(req: NextRequest) {
  try {
    const ip = await clientIp();
    const ipLimit = await rateLimitDb(`reset:ip:${ip}`, 5, 15 * 60 * 1000);
    if (!ipLimit.ok) {
      return NextResponse.json(
        { error: "Too many reset requests from this network. Try again later." },
        { status: 429 }
      );
    }

    const contentType = req.headers.get("content-type") ?? "";
    let data: Record<string, unknown> = {};
    if (contentType.includes("application/json")) {
      data = await req.json();
    } else {
      const fd = await req.formData();
      data = Object.fromEntries(fd) as Record<string, unknown>;
    }

    const email = z.string().email().safeParse(String(data.email ?? "").trim());
    if (!email.success) {
      return NextResponse.json({ error: "Enter a valid email address" }, { status: 400 });
    }
    const result = await requestResetTx(email.data);
    if (!result.ok) {
      return NextResponse.json({ error: result.error }, { status: 400 });
    }
    return NextResponse.json({ success: true });
  } catch (err: unknown) {
    logServerError("auth/forgot-password", err);
    return NextResponse.json(
      { error: "Something went wrong. Try again." },
      { status: 500 }
    );
  }
}
