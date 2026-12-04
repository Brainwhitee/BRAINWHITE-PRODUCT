# Production readiness — living checklist
Agents: read this before every task and update it when you change anything below.

## A. Blockers before real customers (from README "Known gaps" — audit each, don't assume)
- [x] Postgres in production (SQLite does not persist on Vercel). Provider switched in
      prisma/schema.prisma, migrations generated for Postgres, DATABASE_URL set on Vercel.
- [x] Real email provider in src/lib/mailer.ts (invites, verification, password reset).
- [x] Email verification + password reset flows.
- [x] Rate limiting on login, signup, reset, chat and other expensive endpoints.
- [ ] Background work not tied to in-process timers: `/api/cron/tick` runs reminders/reports and
      `/api/jobs/run` runs the durable `Job` queue with lease-based recovery. Still open: move
      `void syncRepository` onto the job queue and configure a production schedule for `/api/jobs/run`.
- [x] Demo accounts removed from production; seed only runs in dev. ALLOW_LOCAL_REPOS=false.
- [x] Fresh ENCRYPTION_KEY and GITHUB_WEBHOOK_SECRET generated for production.
- [ ] Handout storage on object storage, not local disk. Code done (driver `vercel-blob`, private access, src/lib/storage.ts); needs a **private** Blob store connected to the Vercel project (section B).
- [x] Automated tests + CI green; error monitoring (e.g. Sentry); structured logging.
- [ ] Privacy/Terms pages, data export/delete path, backup + restore tested.

## B. Environment variables (keep in sync with .env.example)
| Var | Required in prod | Where to get it | If missing |
|---|---|---|---|
| DATABASE_URL | yes | Neon/Supabase/Vercel Postgres | app refuses to start |
| ENCRYPTION_KEY | yes | `openssl rand -hex 32` (exactly 64 hex chars) | app refuses to start (checked in src/instrumentation-node.ts); no fallback key exists. Rotating it makes stored GitHub PATs unreadable, so orgs must re-save them |
| CRON_SECRET | yes (min 32 chars) | `openssl rand -hex 32`; set on Vercel Production. Vercel Cron sends it automatically as `Authorization: Bearer <CRON_SECRET>` | `/api/cron/tick` and `/api/jobs/run` answer 503, so scheduled reminders, reports and jobs never run in production |
| APP_URL | yes | your production URL | email links break |
| GITHUB_WEBHOOK_SECRET | yes | you choose, set in GitHub webhook | webhook rejected |
| AUTO_SYNC_ON_PUSH | no | set to `true` to enable | off: pushes do not trigger a sync (default, safe on deploy) |
| OSS_MODE_ENABLED | no | set to `true` to enable (only after migration `20261202120000_oss_foundation` is applied) | off (default): `canReadPublicRepo` denies every read; no UI uses the flag yet. Values other than `true`/`false` throw |
| GEMINI_API_KEY / GROQ_API_KEY | optional | aistudio.google.com / console.groq.com | "AI not configured" state |
| MAX_LLM_MODULE_SUMMARIES / MAX_LLM_SUMMARIES | no | whole numbers 0-500 (defaults 25 / 26) | defaults apply; a malformed value fails the sync with a clear error |
| GitHub OAuth id/secret | optional | GitHub OAuth app | dev form disabled in prod |
| GITHUB_APP_CLIENT_ID / GITHUB_APP_CLIENT_SECRET | yes, to connect a GitHub App installation | GitHub App settings > General (enable user authorization during installation) | installs rejected as unverifiable |
| Google OAuth id/secret | optional | Google Cloud Console | Google button shows "not configured" |
| Email provider key (RESEND_API_KEY) | yes | Resend/SMTP | "email not configured" state |
| DEMO_REQUEST_TO | yes (for /book-demo) | any mailbox you own, e.g. your founders' shared inbox | /book-demo returns 503 "not configured"; no email is sent |
| STORAGE_DRIVER | no | `vercel-blob` (default in production) or `local` (dev only; refused in production) | unset = `vercel-blob` in production, `local` elsewhere; an unknown value = "File storage is not configured" |
| BLOB_READ_WRITE_TOKEN | yes (handouts) | Vercel > Storage > Create Blob store (access: Private) > Connect to project; Vercel injects it | handout uploads show "File storage is not configured"; downloads return 503. Existing objects need the same store's token |
| REPO_IMPORT_MAX_REPO_MB | no | positive integer, default 300 | default used. Refuses a GitHub import before download when GitHub reports a larger size (GitHub counts git history, so it overestimates the checkout) |
| REPO_IMPORT_MAX_EXTRACT_MB | no | positive integer, default 500 | default used. Aborts extraction once the tarball's uncompressed entries exceed it; /tmp is cleaned |
| REPO_IMPORT_MAX_ENTRIES | no | positive integer, default 20000 | default used. Aborts extraction above this many tar entries |
| REPO_IMPORT_MAX_FILES | no | positive integer, default 8000 | default used. Indexes at most this many files after filtering; the sync run reports "Partial index" |

An import over the first three caps fails its sync run with "Repository is too large to import." A set but invalid value (not a positive integer) fails the sync instead of silently using the default.

### Durable job runner (/api/jobs/run)
- `GET|POST /api/jobs/run` claims due rows of the `Job` table (src/lib/domain/jobs.ts), runs the handler registered for each
  type (src/lib/jobs/runner.ts) and records the result. Auth uses the same `CRON_SECRET` as `/api/cron/tick`: 503 when it is
  unset or under 32 chars, 401 when the bearer token does not match.
- Invoke from Vercel Cron or any external scheduler sending `POST https://<APP_URL>/api/jobs/run` with the bearer header,
  every 1 to 5 minutes. No schedule is added for this route yet.
- Per invocation: up to 20 jobs and 270 s (`maxDuration` 300 needs Pro; on Hobby lower both in the route); no new job starts in
  the last 30 s. A job cut off by a timeout or crash is retried after its 5 minute lease expires, with exponential backoff
  (30 s doubling to 1 h) and 5 attempts by default, then FAILED.
- Handlers must be idempotent (at-least-once delivery) and short; split long work into small jobs that record progress. The
  registry is empty today; moving syncRepository onto it is the next PR. Not included: UI to list and retry failed jobs.

### Scheduled jobs (cron)
- Production runs reminders and reports through `GET|POST /api/cron/tick`. vercel.json schedules it once a day
  (06:00 UTC), because Vercel Hobby rejects any deploy whose crons run more often than daily. The in-process
  `setInterval` in src/instrumentation-node.ts runs only when NODE_ENV is not `production`.
- With the daily schedule, 24h reminders and overdue alerts can be up to a day late. For a 15-minute cadence either
  move to Vercel Pro and set the schedule back to `*/15 * * * *`, or keep the daily entry and add an external
  scheduler that sends `POST https://<APP_URL>/api/cron/tick` with `Authorization: Bearer <CRON_SECRET>` every
  15 minutes.
- Concurrent ticks: reminder flags are claimed atomically, so overlapping ticks do not double-send reminders.
  Overdue alerts (in-app notifications only) and weekly/final reports have no claim, so two ticks running at the
  same moment can duplicate them, and a duplicate report also sends a duplicate email. Sequential ticks are safe.
  Fixing this needs a schema change (follow-up).

## C. Release checklist (per deploy)
1. CI green on the PR; CodeRabbit comments resolved.
2. Migration reviewed; backup taken; `prisma migrate deploy` run BEFORE new code serves traffic.
3. New env vars set in Vercel (Production + Preview).
4. Smoke test on preview URL: signup/login, invite, learning flow, task/PR webhook, password reset, email verification.
5. Deploy; watch logs/errors 15 min; rollback plan = revert commit + (if needed) down-migration.

## D. Auth features status (new in auth hardening)
- [x] bcrypt password hashing (cost 12)
- [x] DB sessions with httpOnly secure cookies
- [x] Email/password signup with org creation
- [x] Email/password login with rate limiting + lockout (5 failures → 15 min)
- [x] Per-IP rate limits on auth endpoints (signup 10/15min, login 20/15min, reset 5/15min)
- [x] Password reset flow (1h token, email via Resend, logs out all sessions)
- [x] Email verification flow (24h token, banner + resend for unverified users, grandfathered existing users)
- [x] GitHub OAuth (existing, refactored to shared resolver, fetches primary verified email)
- [x] Google OAuth (new, mirrors GitHub flow, env-gated)
- [x] Invite acceptance issues verification email
- [x] Support chat bot works (Groq qwen model responds)
- [x] Tests: unit/integration via vitest with transactional rollback

## E. Schema changes (auth hardening migrations)
- `User.emailVerifiedAt DateTime?` — backfilled to `createdAt` for existing rows (legacy verified)
- `AuthToken` — single-use hashed tokens for password reset + email verification
- `LoginAttempt` — fixed-window rate limiting + lockout (global, not org-scoped)
- `OAuthAccount` — Google/GitHub links, unique on (provider, providerUserId), keeps GitHub legacy fields in sync

## F. Design & UI Aesthetics Standards
- Strict Executive Hierarchy: Only clean Heading (h1) and Subheading (p). No redundant secondary subheadings.
- No Clutter Badges or Colored Banners: Absolutely no colored pill banners, micro-labels (text-[9px]/text-[10px]), pulsing colored dots (animate-pulse), or red/green status boxes on cards.
- No Backend Internal Leakage: Never disclose backend LLM or infrastructure providers in user-facing UI (e.g. NEVER show "⚡ via grok", "powered by gemini", "served via groq", etc.).
- No Decorative Emojis or Artificial Versioning: Do not litter titles, cards, or buttons with emojis (⚡, 🚀, 🎉) or artificial labels like "v1", "part1", "beta".
- Minimalist Typography: Use high-contrast, clean typography (slate-950 / white) with subtle muted secondary text (slate-500). Maintain an uncluttered, modern enterprise aesthetic.