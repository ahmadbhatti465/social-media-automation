# Build log

Phases are developed on separate branches and merged into `main` when green.

| Phase | Branch | Scope | Status |
|---|---|---|---|
| 0 | `main` | Repo, Docker stack, Postgres/Redis, Caddy, scripts | ✅ done |
| 1 | `main` | Multi-tenant schema, seed + demo data, auth primitives | ✅ done |
| 2 | `feat/phase-2-engine` | Compliance, scoring, captions, providers (mock+real), REST API | ⏳ in progress |
| 3 | `feat/phase-3-studio` | Approval queue, calendar, listings, leads, calls, reports | ⏳ |
| 4 | `feat/phase-4-automation` | n8n workflows: speed-to-lead, listing kit, reactivation, reports | ⏳ |
| 5 | `feat/phase-5-hardening` | Tests, smoke script, runbook, production checklist | ⏳ |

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
