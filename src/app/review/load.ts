import { requirePermission } from "@/lib/auth";
import { listMyLearners, listWaitingForReview } from "@/lib/domain/review-queue";

// Server-side gate + data for /review. Staff only (OWNER, MANAGER, MENTOR); unauthenticated visitors
// are redirected to /login and candidates to /learn by requirePermission.
export async function loadReviewQueue() {
  const me = await requirePermission("members:view");
  const [learners, reviews] = await Promise.all([listMyLearners(me.orgId, me.id), listWaitingForReview(me.orgId, me.id)]);
  return { me, learners, reviews };
}
