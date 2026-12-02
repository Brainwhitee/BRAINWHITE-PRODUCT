-- Founder runs this manually on production after backup; agents never run it.
--
-- Scrubs raw token links from EmailLog rows written before #60. It applies the same redaction as
-- redactTokens() in src/lib/mailer.ts, in the same order:
--   1. /invite/<token>                  -> /invite/[redacted]
--   2. ?token= / &token= / &amp;token=  -> token=[redacted]   (case-insensitive, like the /gi flag)
-- Only "body" is touched; mailer.ts never put tokens in "subject" or "to".
--
-- Idempotent: a row is updated only when redacting it would change it, so a second run updates 0 rows
-- and already-redacted rows are left as they are. The JS \s class is written as [:space:] here.
-- Invite and reset tokens are base64url, so the two classes end a token at the same character.
--
-- How to run (psql, against production, after a backup):
--   1. Run the preview SELECT and note the count.
--   2. Run BEGIN and the UPDATE. Check that the UPDATE row count equals the preview count.
--   3. The check SELECT must return 0. Then COMMIT (or ROLLBACK if anything looks wrong).

-- Preview: rows that still contain a raw token link.
SELECT count(*) AS rows_to_scrub
FROM "EmailLog"
WHERE (body LIKE '%/invite/%' OR body ILIKE '%token=%')
  AND body <> regexp_replace(
        regexp_replace(body, '(/invite/)[^[:space:]"''<>?#&/]+', '\1[redacted]', 'g'),
        '((?:[?&]|&amp;)token=)[^&[:space:]"''<>#]+', '\1[redacted]', 'gi');

BEGIN;

UPDATE "EmailLog"
SET body = regexp_replace(
      regexp_replace(body, '(/invite/)[^[:space:]"''<>?#&/]+', '\1[redacted]', 'g'),
      '((?:[?&]|&amp;)token=)[^&[:space:]"''<>#]+', '\1[redacted]', 'gi')
WHERE (body LIKE '%/invite/%' OR body ILIKE '%token=%')
  AND body <> regexp_replace(
        regexp_replace(body, '(/invite/)[^[:space:]"''<>?#&/]+', '\1[redacted]', 'g'),
        '((?:[?&]|&amp;)token=)[^&[:space:]"''<>#]+', '\1[redacted]', 'gi');

-- Check: must return 0 before COMMIT.
SELECT count(*) AS rows_still_unscrubbed
FROM "EmailLog"
WHERE (body LIKE '%/invite/%' OR body ILIKE '%token=%')
  AND body <> regexp_replace(
        regexp_replace(body, '(/invite/)[^[:space:]"''<>?#&/]+', '\1[redacted]', 'g'),
        '((?:[?&]|&amp;)token=)[^&[:space:]"''<>#]+', '\1[redacted]', 'gi');

COMMIT;
