# Build log

Status as of **2026-12-02**. The stack runs end-to-end in `MOCK_MODE=true` with
no provider keys, and has been hardened for production deployment.

| Phase | Scope | Status |
|---|---|---|
| 0 | Repo, Docker stack, Postgres/Redis, Caddy, scripts | ✅ done |
| 1 | Multi-tenant schema, seed + demo data, auth primitives | ✅ done |
| 2 | Compliance, scoring, captions, providers (mock + real), REST API | ✅ done |
| 3 | Approval queue, calendar, listings, leads, calls, reports | ✅ done |
| 4 | n8n workflows: speed-to-lead, listing kit, reactivation, reports | ✅ done |
| 5 | Tests, smoke scripts, runbook, production checklist, backups | ✅ done |
| 6 | Production hardening: env validation, auth/webhook security, Postgres 17, n8n task runner, Linux ops scripts, migrate tooling | ✅ done |

## Phase 0 — foundation

- `docker-compose.yml`: postgres 17, redis 7, n8n 2.49.9 in queue mode + worker +
  external task runner, studio, optional Caddy behind the `proxy` profile.
- MinIO public images were withdrawn (Docker Hub repo gone, Quay returns 401), so
  storage uses a driver interface with a `local` backend by default and `s3`
  available for any S3-compatible endpoint.
- `infra/postgres/01-init.sh` creates the least-privilege `app` role and schema.
- `scripts/bootstrap.ps1`, `setup.ps1`, `dev.ps1`, `test.ps1`.

## Phase 1 — data layer

- `studio/db/schema.sql`: 20 tables, multi-tenant on `clients.id`, status enums as CHECK constraints.
- `studio/db/seed.sql`: one demo client, owner + agent users, social account rows.
- `studio/db/demo.sql`: 6 content items, 5 leads, an appointment, a call, cost ledger rows.
- `studio/lib/{db,auth,types,format}.ts`: pg pool, HMAC cookie sessions, magic-link tokens.
- `npm run db:reset` reads `.env.local` / `.env` and rebuilds + seeds in one step.
- The Studio connects as the `app` role with `search_path=app,public`.

### Security note
`next@15.1.6` was flagged (CVE-2025-66478); pinned to `15.5.29` and React `19.3.1`.

## Phase 2 — engine and API

- `studio/lib/compliance.ts`: Fair Housing patterns, disclosure enforcement
  (brokerage, license, Equal Housing), TCPA quiet hours, DNC checks.
- `studio/lib/ai.ts`: deterministic mock copy/images plus OpenAI adapters.
- `studio/lib/render.ts`: local ffmpeg video render with burned-in caption;
  Creatomate is not required.
- `studio/lib/storage.ts`: local-disk and S3 adapters with one interface.
- `studio/lib/leads.ts`: lifecycle, scoring, call queue, Vapi tools, call cost.
- REST API under `/api/v1`: health, content, leads, calls, listings, publishing,
  reports, compliance. Media is served by `/api/media/<key>` (public read for
  social platforms; uploads require a session).
- API key auth fails closed in production; webhooks accept
  `VAPI_WEBHOOK_SECRET` / `POSTIZ_WEBHOOK_SECRET` with an API-key fallback.

## Phase 3 — Studio

- Pages: overview, login, approvals deck + detail, calendar, leads list + detail,
  calls, listings list/new/detail, analytics, settings.
- Server actions in `studio/lib/actions.ts`; no business logic is duplicated in
  n8n.
- Approval is blocked unless `compliance_jsonb.passed` is true. Approved items
  publish through Postiz (scheduled when `scheduled_at` is set).
- Design system and layout in `studio/app/globals.css` + shared components.
- Email + password auth with scrypt hashes, case-insensitive email matching,
  rate-limited sign-in/signup, and a one-time email-link fallback. Creating an
  account provisions a client workspace and its first owner in one transaction.
  Dev auto-login for the email link works in mock mode or when
  `ALLOW_DEV_LOGIN=true`; production should keep both off.

### 2026-12-01 — Studio UX hardening

- Added the BUILD-PLAN §6.5 approval queue keyboard shortcuts: `J` / `K` move,
  `A` approves, `R` rejects, `E` opens the edit screen, and `G` regenerates. The
  handler ignores inputs, textareas and modified-key events so typing is never
  mistaken for a shortcut.
- Added per-platform hashtag editing on the content detail screen. The save
  action persists `platform_tags_<platform>` fields through the server action
  and stores them under the matching key in `hashtags_jsonb`.
- Post rendering already selects per-platform tag sets in `platformText`.

## Phase 4 — n8n automation

Fourteen versioned workflows in `n8n/workflows/`:

| # | Workflow |
|---|---|
| 01 | Content: weekly ideation |
| 02 | Content: produce drafts |
| 03 | Content: produce video |
| 04 | Approval dispatch |
| 05 | Publish sync (Postiz) |
| 08 | Leads: enrich + score |
| 10 | Calls: queue builder |
| 11 | Call processing (Vapi relay) |
| 13 | Ops: error alert |
| 14 | Weekly report |
| 20 | Speed to lead |
| 23 | Listing launch kit |
| 26 | Database reactivation |
| 28 | Fair Housing + ad-rule gate |

All JSON parses and every connection target resolves. `bootstrap.ps1` imports
them once; `-ForceWorkflows` re-imports, and the workflow count is checked
before import so a second bootstrap does not create duplicates.

## Phase 5 — hardening and verification

Verified locally on 2026-12-01:

- `npm run typecheck` — passed.
- `npm test` — 30/30 passed.
- `npm run build` — passed (Next.js 15.5.29, standalone output).
- `docker compose config` — valid.
- `npm run db:reset` — schema + seed + demo applied.
- `./scripts/bootstrap.ps1 -SkipInstall -SkipSeed` — healthy Studio + n8n,
  14 workflows present, no duplicates on re-run.
- `./scripts/smoke.ps1` — health, lead ingest/score, ideate → produce →
  approve → publish webhook, listing kit ffmpeg render, Vapi tool calls and
  end-of-call report, weekly report all passed.
- `./scripts/ui-smoke.ps1` — all authenticated pages and `/login` render.
- `./scripts/backup.ps1` — Postgres custom dump, media archive, n8n workflow
  export, manifest, retention.

## 2026-12-02 — Production hardening (Phase 6)

- `docs/production-plan.md`: production build plan mapping the local stack to
  production deployment, all phases 0–6 complete.
- `studio/lib/env.ts`: centralized env validation (`validateEnv`). Fails fast
  in production when required secrets missing, mock/dev-login left on, or
  provider keys unset with `MOCK_MODE=false`.
- `studio/middleware.ts`: runtime env validation middleware that returns 503 on
  misconfiguration without blocking `next build`.
- `studio/lib/actions.ts` (`loginAction`): dev login restricted to non-production;
  production always requires real magic-link email flow.
- `studio/lib/api-auth.ts` (`checkWebhook`): in production, webhook without its
  own shared secret fails closed (503) instead of falling back to API key.
- `.env.example`: production-safe defaults — `MOCK_MODE=false`,
  `ALLOW_DEV_LOGIN=false`, `APP_URL=https://...`, all secrets marked
  `<replace-me>`, `SEED_DEMO=false`, `N8N_RUNNERS_AUTH_TOKEN=<replace-me>`.
- `docker-compose.yml`: Postgres `17-alpine` (n8n 2.x officially supports 17+);
  n8n external task runner configured (`N8N_RUNNERS_MODE=external`,
  `N8N_RUNNERS_AUTH_TOKEN`, `n8n-task-runner` service).
- `infra/caddy/Caddyfile`: production HTTPS redirect (`:80` → 308), production
  host defaults (`studio.example.com`, `n8n.example.com`), security headers.
- Linux ops scripts (all executable): `scripts/bootstrap.sh`,
  `scripts/backup.sh`, `scripts/demo.sh`, `scripts/smoke.sh`,
  `scripts/health.sh`.
- `scripts/migrate-postgres.sh`: Postgres 16 → 17 dump/restore migration
  (stops stack, dumps DB, recreates volume, restores dump, restarts stack).
- Verified: typecheck, 30/30 tests, `next build`, `docker compose config`.

Also added:

- `docs/runbook.md`: deploy, env reference, backups/restore, monitoring,
  incidents, security checklist, go-live checklist.
- `docs/compliance.md`: Fair Housing, TCPA/DNC/quiet hours, A2P 10DLC and
  AI-call disclosure policy.
- `scripts/common.ps1`: shared env, secret, Docker, health-wait helpers.

## Known limitations / next steps

- **Postiz Cloud for v1:** the workflow and adapter target the hosted API. A
  self-hosted Postiz switch would need a separate adapter and Temporal stack.
- **Media:** local disk is the default. S3 is supported but MinIO is not part of
  the default Compose file because its public images were unavailable.
- **Client inputs:** the five answers in BUILD-PLAN §17 are still required for
  real market copy, pricing bands, MLS access, database import, and brokerage
  disclosures.
- **Provider accounts:** A2P 10DLC, Vapi number, Postiz integrations, Resend
  domain, and OpenAI keys are needed before `MOCK_MODE=false`.
- **Brokerage/legal approval:** ad copy, disclosure format, Fair Housing
  blocklist must be approved in writing before go-live.
- **Supervised pilot:** ~50 calls recorded and reviewed before widening AI call
  automation.
- Docker smoke tests require a running daemon.

## Competitor intelligence + hardening (2026-12-21)

- New: daily competitor sync → rank → analyse → draft (`studio/lib/competitors*.ts`,
  `/competitors` page, `/api/v1/competitors/*`, n8n workflow `15-competitor-daily`).
  Sources: YouTube Data API, Instagram `business_discovery`, bring-your-own Apify
  actor, manual import. Drafts enter the normal compliance + approval path.
- Safety: per-client advisory lock, cost-cap check, LLM output coercion, competitor
  text treated as untrusted data in prompts, 90-day post retention, mock rows purged
  when `MOCK_MODE` is off.
- Fixed: media upload trusted client MIME and filename extension (stored XSS via
  `.svg`) — now magic-byte checked, extension from verified type; media route sends
  `nosniff` + sandbox CSP; `/api/v1/health` no longer leaks DB errors or counts to
  unauthenticated callers; S3 `minioadmin` fallback now fails closed in production.
- Not yet verified: new tables against a live Postgres, and live YouTube/Instagram/
  Apify responses (Docker was not running).

## 2026-12-22 — Goal-driven social GaaS module (branch `feat/goal-gaas`)

Added alongside the real-estate pipeline (nothing existing was removed):
- **Schema:** `campaign_goals` (10-state machine), `campaign_goal_transitions`, `agent_steps` (audit + SSE source), `campaign_posts`, `post_metrics`, `brand_memory`, `social_connections` (encrypted), `workspace_settings` (autopilot), token/goal columns on `cost_ledger`. RLS on all new tenant tables via `app.client_id` (`lib/tenant.ts` `withTenant`).
- **Agents** (`lib/agents/`): strategist, creator (`draft_platform_post`), critic (deterministic rules + LLM review, fails closed), publisher; typed tool registry with risk-tier gate (`risk.ts`). Claude via `lib/llm.ts`; OpenAI stays for images.
- **Workers** (`worker/index.ts`, BullMQ on Redis): orchestrator advances one state per job; publisher claims posts atomically (idempotency key + `SKIP LOCKED`), exponential backoff on retries. New `worker` compose service.
- **UI/API:** `/command-center` (launcher, autopilot, goal list), `/command-center/[id]` (live SSE stream, approval queue, ROI ledger), `GET /api/goals/[id]/events` (SSE, `Last-Event-ID` resume).
- **Fix:** `content.approve` no longer re-publishes an already `scheduled` item (double-click double-post).
- **Tests:** unit (`goal-gaas.test.ts`) + DB integration (`GOAL_IT=1`, run as the non-superuser `app` role so RLS is real).

Deviations from the plan: embeddings are `real[]` (stock `postgres:17-alpine` has no pgvector); SSE tails `agent_steps` by `seq` instead of Redis pub/sub.

Follow-up (same day) closed the gaps above: see "GaaS v2" below.

## 2026-12-22 — GaaS v2: native connections, real metrics, replies, rate limits, RAG

- **OAuth + native publishing** (`lib/platforms/`): LinkedIn, X (PKCE), Facebook Page (`meta`) and Instagram adapters behind one `PlatformAdapter` interface. `/api/oauth/[platform]/start|callback` with HMAC-signed state, nonce cookie, same-user/owner check. Tokens AES-256-GCM encrypted in `social_connections`; refresh happens inside a row lock so rotating refresh tokens (X) are spent once. A native connection wins over Postiz for that platform; Postiz stays the fallback.
- **Metrics:** `fetch_post_metrics` reads the platform API for natively connected accounts. `partial` lists fields a platform cannot provide (reported as 0): LinkedIn personal impressions/clicks, X reach, Instagram clicks. Posts published through Postiz have no metrics source and the monitor says so.
- **Comments:** `list_comments` + `reply_to_comment` (MEDIUM tier). `lib/goals/engage.ts` triages new comments with the LLM, queues FAQ drafts for a human, and auto-sends only if `auto_reply_enabled` AND the MEDIUM gate is open AND confidence >= 0.8 AND the draft passes the critic with no links (max 5 per post per poll). Own comments are ignored; duplicates blocked by `UNIQUE(post_id, comment_id)`.
- **Rate limiting:** per connection token bucket (`lib/platforms/bucket.ts`, Redis Lua, in-memory fallback). 429s set a shared block from `Retry-After`/`x-rate-limit-reset`. Long waits throw `RateLimitedError` so BullMQ backs off instead of holding a worker. Writes that fail with a network error or 5xx are never auto-retried (outcome unknown; retrying could double-post).
- **Brand-memory RAG** (`lib/memory.ts`): OpenAI `text-embedding-3-small` when `OPENAI_API_KEY` is set, otherwise an offline hashed-lexical embedding (`hash-256`). Vectors from different models are never compared; rows are re-embedded when the model changes. Per-post retrieval (top 8) plus the latest tone note; banned words always apply. UI at `/command-center/memory`. The best post of a completed goal is saved back as a `top_post` memory.
- **Not verified against live APIs:** every adapter is tested against mocked HTTP only. Platform app review/permissions (LinkedIn `w_member_social`, X write tier, Meta app review for page/IG permissions) and exact response shapes still need a real-account check. Instagram needs a public JPEG/PNG URL; SVG mock images are skipped.
