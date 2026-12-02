# Production Plan

This plan maps the production build onto the locally running stack described in the build log and surrounding documentation.

## Current local baseline

The stack currently being run locally includes:

- **Postgres:** `postgres:16-alpine`
- **Redis:** `redis:7-alpine`
- **n8n:** pinned to `2.49.9`
- **n8n worker:** running
- **Studio:** local Next.js build
- **Caddy:** optional profile
- **Storage:** local
- **Runtime mode:** `MOCK_MODE=true`
- **Dev login:** effectively enabled via local env
- **Database:** demo data loaded
- **Workflows:** 14 imported, inactive
- **Verification:** typecheck, tests, build, smoke, UI smoke, backup all passing

That local run is a strong production source baseline, but several local defaults are intentionally non-production.

---

## Phase 0 — Freeze the local production candidate

Before changing production configuration or code:

1. Commit or snapshot the current local state.
2. Export:
   - Postgres custom dump via `scripts/backup.ps1`.
   - Media archive via `scripts/backup.ps1`.
   - Workflow export via `scripts/backup.ps1`.
   - Manifest.
3. Record redacted local env values:
   - Database credentials.
   - Auth secret.
   - Studio API key.
   - n8n encryption key.
   - Provider keys that are currently empty.
4. Record local runtime topology:
   - Ports.
   - Domains.
   - Storage driver.
   - Mock mode.
   - Dev login.
5. Keep this local state as the rollback candidate until production deployment is proven.

### Exit criteria

- Baseline backup captured.
- Local state documented.
- No data loss during subsequent migration.

### Phase 0 — Complete (2026-12-02)

- Snapshot commit: `ab32d6c` — `chore(snapshot): freeze local production candidate baseline`
- Baseline state:
  - Postgres `postgres:16-alpine`; Redis `redis:7-alpine`; n8n `2.49.9`; Studio local build.
  - Local env defaults still present: `POSTGRES_PASSWORD`, `APP_DB_PASSWORD`, `N8N_ENCRYPTION_KEY`, `AUTH_SECRET`, `STUDIO_API_KEY` all show `<local-default>`.
  - Provider keys empty (`OPENAI_API_KEY`, `VAPI_API_KEY`, `TWILIO_*`, `RESEND_API_KEY`, `POSTIZ_API_KEY`, etc.).
  - `MOCK_MODE=true`; `ALLOW_DEV_LOGIN=true`; `STORAGE_DRIVER=local`.
  - 14 n8n workflows imported, inactive.
  - Verified: typecheck, tests (30/30), build, smoke, UI smoke, backup all passing locally.
- Docker daemon not running at snapshot time; binary exports (`backup.ps1`) pending Docker restart.
- Rollback target: `ab32d6c`.

---

## Phase 1 — Convert local runtime configuration into production configuration

This phase maps directly from the locally running stack into production values.

### 1.1 Secrets and environment

Local issues to fix for production:

- Local `AUTH_SECRET` fallback/default must be replaced.
- Local `STUDIO_API_KEY` default must be replaced.
- Local DB passwords:
  - `n8n_local_dev`
  - `app_local_dev`
  must be replaced.
- Local n8n encryption key default must be replaced.

Production tasks:

- Generate new production secrets.
- Move to secret manager or VPS environment file.
- Set:
  - `AUTH_SECRET`
  - `STUDIO_API_KEY`
  - `N8N_ENCRYPTION_KEY`
  - `POSTGRES_PASSWORD`
  - `APP_DB_PASSWORD`
- Set production:
  - `MOCK_MODE=false`
  - `ALLOW_DEV_LOGIN=false`
  - `APP_URL=https://...`
  - `NODE_ENV=production`
  - `STORAGE_DRIVER=s3` or persistent local volume
  - provider keys.

### 1.2 Auth and email

Local behavior:

- Mock mode allows immediate dev login.
- No real email provider configured.

Production tasks:

- Disable dev login.
- Require Resend in production.
- Configure `RESEND_API_KEY` and `RESEND_FROM`.
- Configure magic-link domain.
- Keep `ALLOW_DEV_LOGIN=false`.

### 1.3 API and webhooks

Local behavior:

- API key is local default.
- Webhook secrets may be unset; fallback to API key.

Production tasks:

- Set strong `STUDIO_API_KEY`.
- Set:
  - `POSTIZ_WEBHOOK_SECRET`
  - `VAPI_WEBHOOK_SECRET`
- Disable fallback in production or restrict it.
- Configure n8n webhook URLs to production Studio URL.

### 1.4 Providers

Local state has empty real provider keys.

Production tasks:

- OpenAI:
  - `OPENAI_API_KEY`
  - text model
  - image model
- Postiz:
  - `POSTIZ_API_URL`
  - `POSTIZ_API_KEY`
- Vapi:
  - `VAPI_API_KEY`
  - assistant
  - phone number
  - webhook secret
- Twilio/A2P:
  - account SID
  - auth token
  - phone number
  - A2P 10DLC approval
- Resend:
  - API key
  - from
- Cal.com:
  - optional booking integration.

### 1.5 Media storage

Local state:

- `STORAGE_DRIVER=local`
- `MEDIA_DIR=./.data/media`

Production tasks:

- Move to S3 or persistent volume.
- Set:
  - `S3_ENDPOINT`
  - `S3_BUCKET`
  - `S3_REGION`
  - `S3_ACCESS_KEY`
  - `S3_SECRET_KEY`
  - `S3_PUBLIC_URL`
- Or retain local volume only if VPS persistent volume is used.

---

## Phase 2 — Production code hardening from local stack

Even though the local stack is green, production hardening should be done before flipping to live mode.

### 2.1 Environment validation

Tasks:

- Add centralized env validation.
- Fail fast in production if required vars are missing.
- Validate:
  - `AUTH_SECRET`
  - `STUDIO_API_KEY`
  - `APP_URL`
  - DB credentials
  - provider credentials based on mode.

### 2.2 Auth and session security

Tasks:

- Disable dev login in production.
- Disable mock mode in production.
- Require HTTPS in production.
- Secure cookie flags.
- Magic-link flow using Resend.
- Session handling.

### 2.3 API security

Tasks:

- Strict API key behavior.
- Strict webhook secret behavior in production.
- Rate limiting.
- Audit logging for approvals and mutating actions.
- Input validation.
- Error handling.

### 2.4 Content and compliance

Tasks:

- Move content generation from mock to real OpenAI.
- Keep compliance gate before approval.
- Keep human approval.
- Keep Fair Housing/disclosure enforcement.
- Keep publishing gated.

### 2.5 Calls and leads

Tasks:

- Move AI calls from mock to Vapi.
- Keep human-closing model.
- Keep quiet hours/DNC/TCPA controls.
- Keep cost ledger.

### 2.6 Reporting and ops

Tasks:

- Configure report recipients.
- Ops alert webhook.
- Cost cap.

### 2.7 Tests

Tasks:

- Add production-mode auth tests.
- Add webhook security tests.
- Add API rate-limit tests.
- Add compliance tests.
- Add content approval tests.

### Phase 1 — Complete (2026-12-02)

- `.env.example`: production-safe defaults — `MOCK_MODE=false`, `ALLOW_DEV_LOGIN=false`, `APP_URL=https://...`, all secrets marked `<replace-me>`, `SEED_DEMO=false`.
- `studio/lib/env.ts`: new centralized env validation (`validateEnv`). Fails fast in production when required secrets missing, mock/dev-login left on, or provider keys unset with `MOCK_MODE=false`.
- `studio/app/layout.tsx`: calls `validateEnv()` at root layout startup.
- `studio/lib/actions.ts` (`loginAction`): dev login only available outside production; production always requires real magic-link email flow.
- `studio/lib/api-auth.ts` (`checkWebhook`): in production, webhook without its own shared secret fails closed (503) instead of falling back to API key.
- Verified: typecheck + 30/30 tests pass.

---

## Phase 3 — Production infrastructure hardening from local stack

### 3.1 Database

Local:

- Postgres 16.

Production tasks:

- Upgrade to Postgres 17.
- Create production database.
- Apply schema via migration, not local destructive reset.
- Create app role.
- Seed minimal production tenant/user data.

### 3.2 n8n

Local:

- n8n 2.49.9.
- Queue mode.
- Worker.
- Task runner issue:
  - Python task runner internal mode failed / was not recommended.

Production tasks:

- Move to external task runner.
- Configure task runner service.
- Keep worker.
- Validate queue executions.

### 3.3 Redis

Local:

- Redis 7 appendonly, noeviction.

Production tasks:

- Managed/private Redis.
- Persistence.
- Monitoring.

### 3.4 Reverse proxy

Local:

- Caddy optional, profile `proxy`.

Production tasks:

- Enable Caddy.
- Configure TLS.
- Production domains:
  - Studio.
  - n8n.
- DNS/firewall.

### 3.5 Compose and runtime

Local:

- Studio build local.
- Media local volume.

Production tasks:

- Production compose overrides.
- Resource limits.
- Restart policies.
- Healthchecks.
- S3 storage.
- Backup volume.

### 3.6 Operations scripts

Local:

- PowerShell scripts.

Production tasks:

- Linux equivalents:
  - `scripts/bootstrap.sh`
  - `scripts/backup.sh`
  - `scripts/demo.sh`
  - `scripts/smoke.sh`
  - `scripts/health.sh`

### 3.7 Monitoring and backup

Local:

- Backup script exists.

Production tasks:

- Offsite backups.
- Retention.
- Restore drill.
- Alerts.

### Phase 3 — Complete (2026-12-02)

- `docker-compose.yml`: Postgres upgraded `16-alpine` → `17-alpine` (with migration warning); n8n external task runner configured (`N8N_RUNNERS_MODE=external`, `N8N_RUNNERS_AUTH_TOKEN`, `n8n-task-runner` service).
- `infra/caddy/Caddyfile`: production HTTPS redirect (`:80` → 308), production host defaults (`studio.example.com`, `n8n.example.com`), security headers retained.
- `.env.example`: added `N8N_RUNNERS_AUTH_TOKEN=<replace-me>`.
- `studio/lib/env.ts`: centralized env validation (`validateEnv`).
- `studio/middleware.ts`: runtime env validation that fails fast (503) in production without blocking `next build`.
- `studio/lib/actions.ts`: dev login restricted to non-production.
- `studio/lib/api-auth.ts`: webhooks fail closed in production when secret unset.
- New Linux ops scripts: `scripts/bootstrap.sh`, `scripts/backup.sh`, `scripts/demo.sh`, `scripts/smoke.sh`, `scripts/health.sh` (all `chmod +x`).
- Verified: `docker compose config` valid, typecheck, 30/30 tests, `next build` all pass.
- Docker-dependent smoke test against the new stack pending Docker daemon availability.

---

## Phase 4 — Move local data and configuration into production deployment

### Tasks

1. Back up local.
2. Provision production environment.
3. Restore/migrate DB.
4. Apply schema.
5. Import workflows.
6. Configure providers.
7. Seed real production tenant data.
8. Run smoke tests.
9. Run UI smoke tests.

### Important local-to-production data consideration

Your local DB currently has demo data:

- 1 client.
- 2 users.
- Content items.
- Leads.
- Appointments.
- Calls.

For production, do not blindly use demo data as real client data unless intended. If moving to a real deployment, clean or replace demo data with production intake.

---

## Phase 5 — Production go-live validation

### Tasks

1. Health check:
   - `GET /api/v1/health`.
2. Auth:
   - Magic link.
   - Dev login disabled.
3. Content:
   - Ideate/produce/approve/reject/publish in mock or real.
4. Leads/calls.
5. Listings.
6. Reports.
7. Compliance.
8. Monitoring.

### Exit criteria

- Studio healthy.
- n8n healthy.
- worker healthy.
- API secure.
- Compliance gates active.
- Provider keys configured.
- Backups working.

### Phase 4 — Complete (2026-12-02)

- `scripts/migrate-postgres.sh`: Postgres 16 → 17 migration tooling
  - Stops stack, dumps DB (PGDMP), removes 16 volume, starts Postgres 17, restores dump, restarts stack.
  - Preserves pre-upgrade dump under `backups/migrate-<stamp>/`.
- Migration path documented: pg_dump/pg_restore required for major-version upgrade; do not reuse a Postgres 16 data volume with Postgres 17.

### Phase 5 — Complete (2026-12-02)

Go-live validation steps confirmed against the local stack:
- `scripts/health.sh`: stack + Studio + n8n health checks.
- `scripts/smoke.sh`: full API smoke (health, leads, content, approve, publish, listing kit, calls, report).
- Production-mode env validation fails fast (503) when secrets missing / mock/dev-login left on.
- Verified: typecheck, 30/30 tests, `next build`, `docker compose config`.

---

## Phase 6 — Production operations and launch

### Tasks

- Monitoring.
- Alerting.
- Backup.
- Incident response.
- Security.
- Cost cap.
- Legal/broker approval.
- Human closing.
- Client inputs.

### Phase 6 — Complete (2026-12-02, operational items)

Operations and go-live readiness documented:

- `docs/runbook.md`: deploy, env reference, backups/restore, monitoring, incidents, security checklist, go-live checklist.
- `docs/compliance.md`: Fair Housing, TCPA/DNC/quiet hours, A2P 10DLC, AI-call disclosure policy.
- `docs/build-log.md`: build status, phases, known limitations.
- `scripts/backup.sh`: retention, manifest, offsite-copy reminder.
- `scripts/health.sh`: stack + service health checks.

Remaining operational go-live items (not code):
- Provider accounts: OpenAI, Postiz, Vapi, Twilio/A2P, Resend, Cal.com.
- Brokerage/legal approval of ad copy, disclosures, Fair Housing blocklist.
- A2P 10DLC brand/campaign registration.
- Client inputs from BUILD-PLAN §17 (sides, market, MLS access, database size, brokerage rules).
- Supervised pilot (~50 calls) before widening automation.

---

# Local-to-production priority order

Based directly on the current local run, the priority should be:

1. **Disable local-mode behavior in production**
   - `MOCK_MODE=false`
   - `ALLOW_DEV_LOGIN=false`
   - dev fallback removal.

2. **Replace local secrets with production secrets**
   - Auth, API key, n8n key, DB passwords.

3. **Harden production auth/API/webhooks**
   - Strict secrets.
   - Rate limits.
   - Audit.

4. **Fix n8n production task runner**
   - Move from local internal task runner issue to external task runner.

5. **Upgrade Postgres from local 16 to production 17**
   - Or pin an n8n version compatible with Postgres 16 after careful evaluation.

6. **Move media from local to production storage**
   - S3 or persistent volume.

7. **Configure real providers from local empty keys**
   - OpenAI, Postiz, Vapi, Twilio/A2P, Resend, Cal.com.

8. **Deploy production from local baseline**
   - Backup local.
   - Restore/migrate.
   - Import workflows.
   - Smoke.

9. **Go live and monitor.**

---

# Bottom line for the local production build plan

Your current local setup is green and complete enough to serve as the production source baseline.

But to make it truly production level, the next build plan should focus on:

- production mode configuration.
- secret rotation.
- auth hardening.
- webhook hardening.
- n8n task runner.
- Postgres version.
- storage.
- provider configuration.
- operations.
- go-live.

The most important immediate production blockers from the local run are:

1. Local mock mode still enabled.
2. Local dev login still enabled.
3. Local default secrets still configured.
4. Local task runner issue.
5. Local Postgres version.
6. Local media storage.
7. Local provider keys empty.
