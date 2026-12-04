import { NextResponse } from "next/server";
import { getUser } from "@/lib/auth";
import { db } from "@/lib/db";
import { isEmailConfigured } from "@/lib/config";
import { issueEmailVerification } from "@/lib/domain/auth";
import { EMAIL_NOT_CONFIGURED_MESSAGE } from "@/lib/verification-banner";

export async function POST() {
  const user = await getUser();
  if (!user) {
    return NextResponse.json({ error: "Not authenticated" }, { status: 401 });
  }
  if (!isEmailConfigured()) {
    return NextResponse.json({ error: EMAIL_NOT_CONFIGURED_MESSAGE }, { status: 503 });
  }

  const sent = await issueEmailVerification(db, user.id);
  if (!sent) {
    return NextResponse.json({ error: "Your email address is already verified." }, { status: 400 });
  }

  return NextResponse.json({ success: true });
}
