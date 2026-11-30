# Real Estate AI Automation

Self-hosted automation platform for real estate agents: speed-to-lead,
listing launch kits, content approval, lead generation, and an AI calling agent.

Built with **n8n** (orchestration) + **Next.js Studio** (approval, CRM, reporting)
+ **Postgres / Redis / MinIO** — all in Docker.

## Documentation

| File | Contents |
|---|---|
| [`BUILD-PLAN.md`](./BUILD-PLAN.md) | Full technical and commercial spec |
| [`HOW-IT-WORKS.md`](./HOW-IT-WORKS.md) | Plain-language walkthrough with scenarios |
| [`docs/runbook.md`](./docs/runbook.md) | Operations, backups, incidents |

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
        └──────────────────────────►  MinIO (media)
                                         │
                                         ▼
                                    Studio UI (approval, CRM)
                                         │
                                         ▼
                                    Postiz → social platforms
```

**Why the split:** n8n owns *when* things happen and retries. The Studio owns
*what is allowed* — Fair Housing checks, scoring, caption rules. Logic lives in
one place and is unit-tested; n8n calls it over HTTP.

## Quick start

```powershell
cp .env.example .env
./scripts/setup.ps1
```

Then:

- Studio — http://localhost:3000
- n8n — http://localhost:5678
- MinIO console — http://localhost:9001

Dev login: any email, or the one in `DEV_LOGIN_EMAIL`.

Everything runs in **MOCK_MODE** by default: no external API calls, no keys
needed. Deterministic fake outputs let you test the whole pipeline end to end.
Set `MOCK_MODE=false` and fill in keys to go live.

## Commands

```powershell
./scripts/setup.ps1        # first run: env, db, deps, schema, seed
./scripts/dev.ps1          # start db + studio in watch mode
./scripts/test.ps1         # unit + integration tests
docker compose up -d       # full stack
docker compose --profile proxy up -d   # + Caddy TLS
```

Media is stored on disk by default (`media/`, mounted as a volume in Docker).
Swap in S3 by setting `STORAGE_DRIVER=s3` — the adapter interface is identical.

## Project status

Phase-by-phase build. See `docs/build-log.md` for what is done and what is next.
