-- AlterTable
-- New rows default to false (not delivered by email), so any code path that forgets to set the flag
-- fails safe: the invitee has to verify their email after accepting.
ALTER TABLE "Invitation" ADD COLUMN "deliveredByEmail" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: invitations still PENDING when this runs were issued by email. Before Copy link (#33) no
-- manager could obtain the raw token of an existing row (only its hash is stored), so these keep
-- today's behaviour and verify on accept. Rows whose token was rotated by Copy link (audit action
-- "invite.link-copied", target = invitation id) were handed to a manager and stay false. So do rows
-- whose invitee has any EmailLog entry that was not SENT, since the link may then have been shown
-- once on screen instead (one-time link on Assign). Both exclusions err towards "verify again".
UPDATE "Invitation" AS i
SET "deliveredByEmail" = true
WHERE i."status" = 'PENDING'
  AND NOT EXISTS (
    SELECT 1 FROM "AuditLog" AS a
    WHERE a."action" = 'invite.link-copied'
      AND a."orgId" = i."orgId"
      AND a."target" = i."id"
  )
  AND NOT EXISTS (
    SELECT 1 FROM "EmailLog" AS e
    WHERE e."orgId" = i."orgId"
      AND e."to" = i."email"
      AND e."status" <> 'SENT'
  );
