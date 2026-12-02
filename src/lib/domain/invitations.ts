import { db, type DbClient } from "../db";
import { newToken, sha256 } from "../crypto";

export const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

// Only the SHA-256 of an invite token is stored, so the raw link cannot be rebuilt later. To hand a
// manager a copyable link we rotate the token: the previous link (e.g. the emailed one) stops working
// and the returned raw token is shown once. Scoped by orgId; only PENDING invitations rotate.
// Returns null when the invitation is unknown, in another organisation, or no longer pending.
export async function rotateInviteToken(orgId: string, invitationId: string, client: DbClient = db) {
  const token = newToken();
  // Rotating hands the raw link to the manager, so it no longer proves mailbox ownership.
  const { count } = await client.invitation.updateMany({
    where: { id: invitationId, orgId, status: "PENDING" },
    data: { tokenHash: sha256(token), expiresAt: new Date(Date.now() + INVITE_TTL_MS), deliveredByEmail: false },
  });
  return count === 1 ? token : null;
}

// Record that the token with this hash reached the invitee by email, so accepting it verifies the
// email. Matching on tokenHash means a rotation in between (Copy link) is never marked delivered.
export async function markInviteEmailed(invitationId: string, tokenHash: string, client: DbClient = db) {
  await client.invitation.updateMany({
    where: { id: invitationId, tokenHash, status: "PENDING" },
    data: { deliveredByEmail: true },
  });
}
