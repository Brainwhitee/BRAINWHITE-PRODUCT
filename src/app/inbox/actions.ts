"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { requirePermission } from "@/lib/auth";
import { markAllNotificationsRead, markNotificationRead } from "@/lib/domain/inbox";
import type { FormState } from "../actions";

const idSchema = z.object({ id: z.string().trim().min(1).max(64) });

export async function markRead(_: FormState, fd: FormData): Promise<FormState> {
  const me = await requirePermission("members:view");
  const p = idSchema.safeParse({ id: fd.get("id") });
  if (!p.success) return { error: "Invalid notification" };
  const changed = await markNotificationRead(me, p.data.id);
  if (!changed) return { error: "Already read or no longer exists" };
  revalidatePath("/inbox");
  return { message: "Marked as read" };
}

export async function markAllRead(): Promise<FormState> {
  const me = await requirePermission("members:view");
  const n = await markAllNotificationsRead(me);
  revalidatePath("/inbox");
  return { message: n === 0 ? "Nothing to mark" : `Marked ${n} as read` };
}
