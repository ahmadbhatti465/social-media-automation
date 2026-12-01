# Build log

Phases are developed on separate branches and merged into `main` when green.

| Phase | Branch | Scope | Status |
|---|---|---|---|
| 0 | `main` | Repo, Docker stack, Postgres/Redis, Caddy, scripts | ✅ done |
| 1 | `main` | Multi-tenant schema, seed + demo data, auth primitives | ✅ done |
| 2 | `feat/phase-2-engine` | Compliance, scoring, captions, providers (mock+real), REST API | ✅ done |
| 3 | `feat/phase-3-studio` | Approval queue, calendar, listings, leads, calls, reports | ✅ done |
| 4 | `feat/phase-4-automation` | n8n workflows: speed-to-lead, listing kit, reactivation, reports | ✅ done |
| 5 | `feat/phase-5-hardening` | Tests, smoke scripts, runbook, backup/restore, go-live checklist | ✅ done |

## Phase 0 — foundation

- `docker-compose.yml`: postgres 16, redis 7, n8n (queue mode) + worker, studio, optional Caddy.
- MinIO public images were withdrawn (Docker Hub repo gone, Quay returns 401), so
  storage uses a driver interface with a `local` backend by default and `s3` available.
- `infra/postgres/01-init.sh` creates the least-privilege `app` role and schema.
- `scripts/setup.ps1`, `dev.ps1`, `test.ps1`.

## Phase 1 — data layer

- `studio/db/schema.sql`: 20 tables, multi-tenant on `clients.id`, status enums as CHECK constraints.
- `studio/db/seed.sql`: one demo client, owner + agent users, social account rows.
- `studio/db/demo.sql`: 6 content items, 5 leads, an appointment, a call, cost ledger rows.
- `studio/lib/{db,auth,types,format}.ts`: pg pool, HMAC cookie sessions, magic-link tokens.
- `npm run db:reset` rebuilds and seeds in one step.

### Security note
`next@15.1.6` was flagged (CVE-2025-66478); pinned to `15.5.29` and React `19.3.1`.

## Phase 2 — engine and API

- `studio/lib/compliance.ts`: Fair Housing blocklist (14 rules) + disclosure checks
  (Equal Housing, brokerage, licence). LLM review only runs when the rules are clean,
  so a local rule failure never depends on a model call.
- `studio/lib/ai.ts`: one interface, two implementations — OpenAI for text/image and
  deterministic mocks for local development. `MOCK_MODE` is resolved per call.
- `studio/lib/content.ts`: ideate → produce (copy, disclosure, media, compliance) →
  approve (re-checks the rules, then publishes) → reject/edit. Video items render
  locally with ffmpeg; image items use the image model.
- `studio/lib/leads.ts`: ingest, deterministic 0–100 score with reasons, SMS/email
  outreach, call queue with quiet hours, Vapi tool handlers (`get_availability`,
  `book_slot`) and end-of-call reports.
- `studio/lib/render.ts`: ffmpeg slideshow (1080×1920, zoompan, title/subtitle,
  optional voiceover). Uses the bundled binary on Windows, PATH inside Docker.
- `studio/lib/storage.ts`: `local` and `s3` drivers behind one interface; media URLs
  are absolute (`APP_URL`) because social platforms fetch them server-side.
- `studio/app/api/v1/**`: health, leads (+score/outreach/call/call-queue), content
  (+produce/approve/reject), listings (+kit), compliance, calls webhook, publish
  webhook, weekly report. API-key auth fails closed in production; webhooks accept
  provider secrets with an API-key fallback.
- `studio/prompts/**`: six versioned prompt files (ideas, copy, hashtags, listing,
  scoring, Fair Housing review, call agent).

## Phase 3 — Studio

- `(app)` layout: sidebar shell, owner vs client scoping, pending-approval badge.
- Overview: funnel, approval backlog, next appointments, spend.
- Approvals: queue and detail with compliance flags, edit, approve, reject.
- Listings: intake form (address, price, beds/baths, photos), launch kit render,
  caption/hashtag/video output.
- Leads: list with score and source, detail with timeline and one-click call.
- Calls: recent calls, outcome, recording/summary.
- Calendar, Analytics, Settings (platforms, quiet hours, brand, compliance).
- Login: passwordless magic link; `ALLOW_DEV_LOGIN`/`MOCK_MODE` shortcut for demos.
- Session cookie is HMAC-signed (`AUTH_SECRET`), `httpOnly`, `sameSite=lax`, and
  `secure` whenever `APP_URL` is HTTPS.

## Phase 4 — automation

- `n8n/workflows/*.json`: versioned, inactive by default, no embedded credentials.
  They read `STUDIO_URL` and `STUDIO_API_KEY` from the environment.
- 01 ideate (Mon 06:00), 02 produce (daily 07:30), 03 video produce, 04 approval
  dispatch, 05 publish sync, 08 scoring, 10 call queue (every 15 min, business
  hours), 11 Vapi relay, 13 error alert, 14 weekly report, 20 speed-to-lead,
  23 listing kit, 26 reactivation, 28 compliance gate.
- Queue-mode n8n with one worker (4 GB host); retries and waits carry the pacing.
- `STUDIO_URL` is `http://studio:3000` inside Compose; Caddy terminates TLS for
  `studio.` and `n8n.` in the `proxy` profile.

## Phase 5 — hardening

- `npm test`: 30 unit tests (compliance rules, formatting, mocks, Twilio signatures,
  API auth) run with `tsx --test`.
- `scripts/smoke.ps1`: end-to-end API run — health, lead ingest/score, ideate,
  produce (video), compliance, approve (Postiz mock), publish webhook, listing kit,
  Vapi availability/booking, end-of-call report, weekly report.
- `scripts/ui-smoke.ps1`: signs a session cookie and checks all twelve authenticated
  routes plus `/login` render (uses `curl.exe`; PowerShell 5.1 drops manual Cookie
  headers).
- `scripts/bootstrap.ps1`, `backup.ps1`, `demo.ps1`, `common.ps1`: one-command
  install, backup/restore, demo data, and shared helpers.
- `docs/runbook.md`: deploy, environment reference, database, backups, monitoring,
  upgrades, incidents, security, go-live checklist.
- `docs/compliance.md`: Fair Housing, TCPA, AI-call disclosure, and the review
  process.

### Known follow-ups (go-live, not code)

- Provide the five client inputs from BUILD-PLAN §17 (sides, market, MLS access,
  database size, brokerage rules).
- Brokerage sign-off on ad copy and disclosures.
- A2P 10DLC approval, Postiz accounts, Vapi number, Resend domain, domain + TLS.
- Flip `MOCK_MODE=false`, `ALLOW_DEV_LOGIN=false`; run the first supervised call.
