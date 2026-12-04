import { redirect } from "next/navigation";
import { requireUser } from "@/lib/auth";

// Signed-in candidate only. Staff go to their dashboard; candidates link GitHub first, same rule as /learn (PLT-03).
export async function requireLearner() {
  const me = await requireUser();
  if (me.role !== "CANDIDATE") redirect("/dashboard");
  if (!me.githubUserId) redirect("/connect-github");
  return me;
}
