# Real Estate AI Automation

Self-hosted automation platform for real estate agents: content generation and
approval, listing launch kits, speed-to-lead, lead scoring, and an AI calling
agent that qualifies and books — a human closes.

Built with **n8n** (orchestration) + **Next.js Studio** (approval, CRM, reporting)
+ **Postgres / Redis / local media** — all in Docker.

## Documentation

| File | Contents |
|---|---|
| [`BUILD-PLAN.md`](./BUILD-PLAN.md) | Full technical and commercial spec |
| [`HOW-IT-WORKS.md`](./HOW-IT-WORKS.md) | Plain-language walkthrough with scenarios |
| [`docs/runbook.md`](./docs/runbook.md) | Operations, backups, incidents, go-live |
| [`docs/compliance.md`](./docs/compliance.md) | Fair Housing, TCPA, AI-call policy |
| [`docs/build-log.md`](./docs/build-log.md) | What is built and what changed |

## Architecture

```
inbound (Zillow email, forms, missed calls, DMs)
        │
        ▼
   n8n workflows ──────────────► Studio API (/api/v1)
   (schedule, retry, fan-out)      (business logic, compliance)
        │                                │
        ▼                                ▼
   providers                        Postgres (schema: app)
   LLM · TTS · video · SMS · call        │
        │                                ▼
        └──────────────────────────►  media volume
                                          │
                                          ▼
                                     Studio UI (approval, CRM)
                                          │
                                          ▼
                                     Postiz → social platforms
```

**Why the split:** n8n owns *when* things happen and retries. The Studio owns
*what is allowed* — Fair Housing checks, scoring, caption rules, quiet hours.
Logic lives in one place and is unit-tested; n8n calls it over HTTP.

## Quick start

Requirements: Docker Desktop (or Docker Engine + Compose v2), Node.js 22+, and
PowerShell 5.1+ on Windows.

```powershell
./scripts/bootstrap.ps1
```

The bootstrap script:

1. creates `.env` from `.env.example` (generating secrets on a fresh install),
2. writes `studio/.env.local` for host-side `next dev`,
3. starts Postgres and Redis,
4. installs dependencies and applies the schema + demo data,
5. builds and starts Studio, n8n, and the n8n worker,
6. imports the versioned workflows into n8n.

Then open:

- Studio — http://localhost:3000
- n8n — http://localhost:5678
- Health — http://localhost:3000/api/v1/health

Sign in at `http://localhost:3000/login` with `owner@example.com` / `demo1234`
(or `agent@example.com` / `demo1234`). You can also create a fresh workspace at
`/signup`; new accounts use email + password, and every account gets its own
client workspace. Outside production the optional one-time email link signs in
immediately when `MOCK_MODE=true`; no email is sent.

Everything runs in **MOCK_MODE** by default: no external API calls, no keys
needed. Images are deterministic SVGs, videos are rendered locally with ffmpeg,
publishing returns a mock post id, calls are logged instead of dialed, and email
is logged instead of sent. Set `MOCK_MODE=false` and fill in provider keys to go
live.

### Demo data

```powershell
./scripts/demo.ps1            # load demo rows if the database is empty
./scripts/demo.ps1 -Reset     # rebuild the schema and reload demo data
./scripts/demo.ps1 -Start     # also start Studio in Docker
```

Demo accounts: `owner@example.com` (owner, sees every client) and
`agent@example.com` (client user, scoped to `demo-agent`). Both use the password
`demo1234`.

## Commands

```powershell
./scripts/bootstrap.ps1        # first run: env, deps, db, containers, workflows
./scripts/setup.ps1            # env + core services only, for local development
./scripts/dev.ps1              # start db/redis, then `next dev`
./scripts/demo.ps1             # load demo data
./scripts/test.ps1             # unit tests
./scripts/smoke.ps1            # API end-to-end checks against a running stack
./scripts/ui-smoke.ps1         # authenticated page-render checks
./scripts/backup.ps1           # postgres + media + workflow backup
```

Useful direct commands:

```powershell
docker compose up -d                                  # full stack
docker compose --profile proxy up -d                  # + Caddy TLS
docker compose logs -f --tail=200 studio n8n n8n-worker
cd studio; npm run typecheck; npm test; npm run build
```

`scripts/bootstrap.ps1 -Reset` rebuilds the database. Do not run it on a
production database.

## Media and storage

Media is stored on the `media` Docker volume by default (`STORAGE_DRIVER=local`).
The Studio serves `/api/media/<key>` publicly because social platforms must be
able to fetch an asset in order to publish it; keys contain a UUID.

Set `STORAGE_DRIVER=s3` and `S3_ENDPOINT` to use S3-compatible storage instead.
The same adapter handles local and S3. MinIO is not part of the default stack
because its public images were unavailable; point the adapter at any S3 service
you run separately.

## Security notes

- Studio connects as the least-privilege `app` Postgres role, scoped to the
  `app` schema. `db:reset` re-grants privileges after rebuilding the schema.
- Passwords are hashed with salted scrypt; sign-in and signup are rate-limited.
  Email addresses are matched case-insensitively and each new account creates
  its own client workspace in a single transaction.
- API routes require `STUDIO_API_KEY` and fail closed in production.
- Webhooks accept `VAPI_WEBHOOK_SECRET` / `POSTIZ_WEBHOOK_SECRET`, with an
  API-key fallback.
- `ALLOW_DEV_LOGIN` and `MOCK_MODE` must both be `false` before exposing a real
  deployment. See `docs/runbook.md` for the production checklist.
- Content cannot be approved unless the Fair Housing / ad-rule gate passes.
- n8n is pinned with `N8N_VERSION` (default `2.49.9`). n8n 2.x officially
  supports Postgres 17+; the current stack matches BUILD-PLAN on Postgres 16 and
  logs a compatibility warning. Upgrade Postgres before a long-lived launch.

## Project status

Phases 0–5 are implemented: data layer, Studio UI and API, n8n workflows,
compliance gates, tests, smoke scripts, runbook, and backup/restore tooling.
Remaining go-live work depends on the five client inputs in BUILD-PLAN §17
(sides, market, MLS access, database size, brokerage rules) and on provider
accounts. See `docs/build-log.md` for details.
