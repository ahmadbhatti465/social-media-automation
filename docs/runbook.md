# Runbook

Operations guide for the real-estate automation stack: Docker Compose, Postgres,
Redis, n8n (queue mode + worker + external task runner), and the Next.js Studio app.

The system is designed so that **nothing publishes, texts, or calls without a
policy check**. When something is wrong, the safe failure is a paused queue, not
a stream of unapproved messages.

---

## 1. What runs where

| Service | Port (host) | Purpose | Data |
|---|---|---|---|
| `studio` | `127.0.0.1:3000` | Approval queue, CRM, API | `media` volume, Postgres `app` schema |
| `n8n` | `127.0.0.1:5678` | Schedules, retries, webhooks | `n8ndata` volume + Postgres `public` schema |
| `n8n-worker` | — | Runs queue-mode executions | shares `n8ndata` |
| `n8n-task-runner` | — | Runs Code nodes for `n8n-worker` (`n8nio/runners`, same version as n8n) | none |
| `postgres` | `127.0.0.1:5432` | n8n state + `app` schema | `pgdata` volume |
| `redis` | internal | n8n queue | `redisdata` volume |
| `caddy` | `80/443` (profile `proxy`) | TLS + reverse proxy | `caddydata`, `caddyconfig` |

`n8n` is pinned with `N8N_VERSION` (default `2.49.9`). The stack runs Postgres
17 (n8n 2.x officially supports 17+).

Media is stored on the `media` volume by default (`STORAGE_DRIVER=local`). If
`S3_ENDPOINT` is set (MinIO, R2, S3), the same adapter writes to the bucket
instead. The Studio serves `/api/media/<key>` publicly because social platforms
must be able to fetch an asset in order to publish it; keys contain a UUID.

---

## 2. First deploy

On the VPS (Linux, Docker + Compose v2):

```bash
git clone <repo> social-automation
cd social-automation
cp .env.example .env
```

Edit `.env` before the first start:

```dotenv
DOMAIN=example.com
APP_URL=https://studio.example.com
N8N_HOST=n8n.example.com
N8N_PROTOCOL=https
WEBHOOK_URL=https://n8n.example.com/
STUDIO_HOST=studio.example.com
ACME_EMAIL=you@example.com
POSTGRES_PASSWORD=<random>
APP_DB_PASSWORD=<random>
AUTH_SECRET=<random 48+ chars>
N8N_ENCRYPTION_KEY=<random 32+ chars>
N8N_RUNNERS_AUTH_TOKEN=<random 32+ chars>
STUDIO_API_KEY=<random 32+ chars>
MOCK_MODE=false            # flip to false once provider keys are configured
ALLOW_DEV_LOGIN=false      # false in production
SEED_DEMO=false            # false in production
```

Generate secrets with:

```bash
openssl rand -hex 32
```

Start the full stack:

**Linux:**

```bash
./scripts/bootstrap.sh
```

**Windows (PowerShell):**

```powershell
./scripts/bootstrap.ps1
```

**Manual:**

```bash
docker compose up -d postgres redis
cd studio && npm ci && npm run db:reset && npm run db:migrate && cd ..
docker compose up -d studio worker n8n n8n-worker n8n-task-runner
```

Verify:

```bash
curl -fsS https://studio.example.com/api/v1/health | jq
docker compose ps
docker compose logs -f studio
```

TLS is enabled by default via Caddy (HTTP → HTTPS 308 redirect). DNS: point
`studio.` and `n8n.` A/AAAA records at the VPS **before** starting Caddy, or
certificate issuance will fail. Ports 80 and 443 must be reachable.

### n8n first login

1. Open `https://n8n.example.com` and create the owner account immediately.
2. Import the workflows:

   ```bash
   docker compose exec -T n8n n8n import:workflow --separate --input=/workflows
   ```

3. Open each workflow, confirm the `STUDIO_URL` / `STUDIO_API_KEY` expressions
   resolve, then activate the ones you want.
4. n8n only relays webhooks (`04`, `05`, `11`, `13`, `20`, `23`, `28`). Scheduled work
   runs in the Studio worker, per workspace, and is turned on under
   Settings → Automation. Leave "Win back old leads" off until the workspace's
   contacts have been checked for consent and opt-outs.
5. Upgrading an older install: deactivate workflows `01`, `02`, `03`, `08`, `10`,
   `14`, `15` and `26` in n8n. They name no workspace, so Studio refuses them.

Workflows are versioned in `n8n/workflows/`. Treat the editor as a staging
area: export changes back to JSON and commit them.

---

## 3. Environment reference

| Variable | Required | Notes |
|---|---|---|
| `DATABASE_URL` | yes | `postgres://app:…@postgres:5432/n8n?schema=app` |
| `MIGRATION_DATABASE_URL` | scripts only | main `n8n` role; used by `db:reset` |
| `AUTH_SECRET` | yes | HMAC key for session cookies; rotate = everyone signs out |
| `STUDIO_API_KEY` | yes in prod | n8n → Studio. Unset in production returns 503 |
| `APP_URL` | yes | absolute URL used in emails and media links |
| `ALLOW_DEV_LOGIN` | no | bypasses email delivery; keep `false` in prod |
| `MOCK_MODE` | yes | `true` = no external calls, deterministic output |
| `N8N_VERSION` | no | Pinned n8n image tag (default `2.49.9`) |
| `N8N_RUNNERS_AUTH_TOKEN` | yes in prod | Shared token between `n8n-worker` and the task runner |
| `ANTHROPIC_API_KEY` | live only | agents and campaigns |
| `WEB_RESEARCH` | no | default `true`: campaigns look up current topics with Claude web search ($10 per 1,000 searches) and show the pages found. Turn web search on in the Claude Console first |
| `STRIPE_SECRET_KEY` / `STRIPE_WEBHOOK_SECRET` | to sell plans | see "Setting up Stripe" below |
| `STRIPE_TAX` | no | `true` = Stripe works out tax. Turn on Stripe Tax and add your registrations first |
| `STRIPE_TRIAL_DAYS` | no | free trial length, default 14; `0` = none |
| `LEGAL_COMPANY_NAME`, `LEGAL_ADDRESS`, `LEGAL_EMAIL`, `LEGAL_GOVERNING_LAW`, `LEGAL_HOSTING` | before selling | fill the gaps in the public terms and privacy pages |
| `LEGAL_REVIEWED` | before selling | keep `false` until a lawyer has approved those pages; until then they say they are drafts |
| `OPENAI_API_KEY` | live only | content text + image generation |
| `POSTIZ_API_URL` / `POSTIZ_API_KEY` | optional | publishing for accounts not connected directly |
| `VAPI_API_KEY` | for calls | outbound calling; without them calls are off |
| `VAPI_WEBHOOK_SECRET` | for calls | Vapi tool-call + end-of-call callbacks |
| `COMMS_APPROVED_COUNTRIES` | no | countries where the AI may call and text (default `US`; `GB`, `CA`, `AU` have rules written but need a lawyer first). Each workspace connects its own Twilio number under Settings |
| `RESEND_API_KEY` / `RESEND_FROM` | live only | magic links + reports |
| `CALCOM_API_KEY` / `CALCOM_EVENT_TYPE_ID` | optional | external booking sync |
| `REPORT_TO` | optional | used only when a workspace has no owner to email |
| `OPS_ALERT_WEBHOOK` | optional | Slack/Discord/Teams URL for workflow 13 |
| `MONTHLY_COST_CAP_USD` | no | soft cap surfaced in Analytics; enforce in provider dashboards too |

`MOCK_MODE=true` is the default. In mock mode:

- no OpenAI, Postiz, Vapi, Twilio, Resend, or Cal.com request leaves the box;
- images are deterministic SVG placeholders and videos are local ffmpeg renders;
- publishing returns a `mock-…` post id;
- calls are logged, not dialed;
- email is logged, not sent;
- login works without email delivery when `MOCK_MODE=true`.

### Setting up Stripe

1. Put the Stripe keys in `.env`. Start with test keys.
2. In `studio/`, run `npm run stripe:setup`. It creates the plans and their local prices.
3. Only after Stripe has agreed in writing that you may sell calls and texts, run
   `npm run stripe:setup -- --calls`. Until then the add-on cannot be bought.

### Settings that are gone

`TWILIO_*`, `VAPI_ASSISTANT_ID` and `VAPI_PHONE_NUMBER_ID` are no longer read. Each
workspace connects its own Twilio number under Settings → Calls, texts & email.

---

## 4. Database

The Studio uses the least-privilege `app` role with `search_path=app,public`.
`infra/postgres/01-init.sh` creates the role on a fresh volume; `db:reset` grants
it rights again after dropping the schema.

```bash
cd studio
npm run db:reset          # schema + seed + demo data (destructive)
npm run db:reset:clean    # schema + seed only
```

Never run `db:reset` on production. For a production schema change:

1. Add an idempotent `ALTER TABLE … IF NOT EXISTS` to `studio/db/schema.sql`
   (or a numbered migration file).
2. Take a backup first.
3. Apply with `cd studio && npm run db:migrate` (baseline changes and numbered migrations).
4. Verify with `\d app.<table>` and a health check.

### Postgres 16 → 17 upgrade

n8n 2.x officially supports Postgres 17+. The stack runs Postgres 17. To upgrade
an existing Postgres 16 deployment:

```bash
./scripts/migrate-postgres.sh
```

This stops the stack, dumps the database (`pg_dump -Fc`), removes the Postgres 16
data volume, starts Postgres 17, restores the dump, and restarts the stack. The
pre-upgrade dump is preserved under `backups/migrate-<stamp>/`.


Useful queries:

```sql
-- approval backlog
SELECT status, count(*) FROM app.content_items GROUP BY status;

-- leads waiting for a call
SELECT id, contact_name, phone, score FROM app.leads
 WHERE dnc_at IS NULL AND phone <> '' AND status IN ('new','qualified','contacted','replied')
 ORDER BY score DESC;

-- month-to-date spend
SELECT pipeline, sum(cost_usd) FROM app.cost_ledger
 WHERE created_at >= date_trunc('month', now()) GROUP BY pipeline;
```

---

## 5. Backups and restore

`scripts/backup.ps1` (Windows PowerShell) or `scripts/backup.sh` (Linux) writes
a timestamped folder under `backups/`:

- `postgres.dump` — full `pg_dump -Fc` (n8n + app schema)
- `media.tar.gz` — the media volume (skipped with a manifest note if no volume exists yet)
- `n8n-workflows/` — workflow export from n8n, or the repo JSON if n8n is down
- `manifest.txt` — UTC time, git commit, versions, file sizes, SHA-256 hashes

Run it nightly (cron / Task Scheduler) and copy the folder off the VPS. The
script keeps the newest 14 timestamped folders by default (`--keep N` changes
that). On Linux:

```bash
0 3 * * * cd /opt/social-automation && ./scripts/backup.sh
```

The dump is written inside the Postgres container and copied out, so the binary
stream is never re-encoded. Each dump is checked for the `PGDMP` header before
the backup is reported successful.

Restore:

```bash
docker compose stop n8n n8n-worker studio
docker compose exec -T postgres dropdb -U n8n n8n
docker compose exec -T postgres createdb -U n8n n8n
docker compose exec -T postgres pg_restore -U n8n -d n8n --clean --if-exists < backups/<stamp>/postgres.dump
docker run --rm -v rea_media:/data -v "$PWD/backups/<stamp>:/backup" alpine \
  sh -c 'rm -rf /data/* && tar xzf /backup/media.tar.gz -C /data'
docker compose up -d
```

If the n8n database was recreated from scratch rather than restored, re-import
the saved workflows:

```bash
docker compose cp backups/<stamp>/n8n-workflows n8n:/tmp/restore-workflows
docker compose exec -T n8n n8n import:workflow --separate --input=/tmp/restore-workflows
```

Test a restore into a throwaway stack at least once per quarter. An untested
backup is a rumor.

---

## 6. Monitoring

- **Studio**: `GET /api/v1/health` returns DB status, row counts, mock/live mode,
  storage mode, and latency. Compose uses it as the container healthcheck.
- **Platform console**: `/admin` shows every workspace, open errors and the job
  queues. Give yourself access from the server; the app itself cannot:

  ```bash
  npm run platform:admin -- grant you@example.com admin   # or: support
  npm run platform:admin -- list
  ```

  `support` can look, resolve errors and open a support session. `admin` can also
  suspend a workspace, requeue a run and control queues. Everything is recorded
  in the operator log.
- **Support sessions** open a customer's workspace read-only for 30 minutes and
  need a reason. The customer sees the session and the reason in their audit log.
- **Errors** from the web app, API and worker are grouped at `/admin/errors`, with
  credentials and personal data removed, and kept for `ERROR_RETENTION_DAYS`.
  Set `SENTRY_DSN` to also send the scrubbed copy to Sentry, for alerts.
- **Traces**: set `OTEL_EXPORTER_OTLP_ENDPOINT` to any OpenTelemetry collector. A
  trace follows a run from the web request through the queue to each model and
  tool call. It holds ids, names and token counts, never prompts or tool data.
- **Queues**: `no worker running` at `/admin/queues` means agents are not moving.
  Start the `worker` service.
- **n8n**: Settings → Executions. Workflow `13 - Ops: error alert` posts failures
  to `OPS_ALERT_WEBHOOK`.
- **Disk**: media grows with every render. Alert at 70% and prune rejected/failed
  media older than 90 days.
- **Cost**: Analytics → spend by pipeline. Also set hard spend limits in OpenAI,
  Vapi, Twilio, and Postiz dashboards; the app cap is a guardrail, not a billing
  control.
- **Deliverability**: watch Resend bounce/complaint rates and Twilio error codes.

Logs:

```bash
docker compose logs -f --tail=200 studio n8n n8n-worker
docker compose logs -f postgres
```

---

## 7. Upgrades

1. Back up.
2. Pull the new code and read `docs/build-log.md` for schema changes.
3. `docker compose build studio worker`, then `cd studio && npm ci && npm run db:migrate`
4. `docker compose up -d studio worker n8n n8n-worker n8n-task-runner`
5. Re-import changed workflows.
6. Run `./scripts/smoke.sh` (Linux) or `./scripts/smoke.ps1` (Windows) against
   a staging URL (not production data).

Pin image tags in production. `n8n:latest` is convenient for development but a
surprise major upgrade during a launch week is not.

Rollback: `git checkout <previous-tag>`, rebuild, `docker compose up -d`, restore
the database only if the schema changed.

---

## 8. Incidents

### Publishing is blocked

Symptom: approval returns “No connected social accounts” or Postiz 4xx.

1. Settings → Platforms: at least one account must be `connected` with a Postiz
   integration id.
2. Check `POSTIZ_API_URL` and `POSTIZ_API_KEY`.
3. In Postiz, confirm the integration has not expired (platform OAuth tokens
   expire, especially Meta and LinkedIn).
4. Reconnect in Postiz, then re-approve from Studio.

### A bad post went live

1. Delete/pause it in the native platform first; Postiz deletion is not instant.
2. In Studio, set the item to `rejected` with a note (or `published` → note).
3. Save the caption, compliance result, and approval record.
4. Add the phrase to `studio/lib/compliance.ts` if it is a new pattern, with a
   regression test in `studio/tests/compliance.test.ts`.
5. Notify the broker. Do not quietly edit the record.

### Calls or texts went out at the wrong time

1. Turn on the workspace's kill switch, or turn off "AI calls" and "Win back old
   leads" under Settings → Automation. Stop workflow `20` in n8n if it is active.
2. Check the workspace's time zone (Settings) and `quietHoursOk()`.
3. Confirm every affected lead has a consent basis and no `dnc_at`.
4. File an incident note; TCPA exposure is legal, not just operational.

### n8n queue is stuck

```bash
docker compose ps
docker compose logs --tail=200 n8n n8n-worker n8n-task-runner redis
docker compose restart n8n-worker n8n-task-runner
```

If executions stay `running`, check Redis memory (`maxmemory-policy noeviction`)
and Postgres connections (`max_connections=60`). Do not delete the queue without
exporting failed executions.

### n8n task runner is down

```bash
docker compose ps n8n-task-runner
docker compose logs --tail=100 n8n-task-runner
docker compose restart n8n-task-runner
```

Confirm `N8N_RUNNERS_AUTH_TOKEN` matches between `n8n-worker` and the task runner,
that the `n8nio/runners` tag equals the n8n version, and that `n8n-worker` has
`N8N_RUNNERS_MODE=external` and `N8N_RUNNERS_BROKER_LISTEN_ADDRESS=0.0.0.0`.

### Studio returns 503 from health / middleware

The Studio middleware validates production environment on startup and returns
503 when required secrets are missing or `MOCK_MODE=true` / `ALLOW_DEV_LOGIN=true`
is left on in production. Check:

```bash
docker compose logs --tail=100 studio
```

Set the missing secrets, flip `MOCK_MODE=false` and `ALLOW_DEV_LOGIN=false`,
then restart Studio.

### Database is down

Studio returns 503 from health. Stop n8n workers to prevent retry storms, fix
Postgres, then restart workers. Never point two Compose projects at one volume.

### Someone asks to be forgotten

1. Mark the lead DNC (`dnc_at`) and stop sequences.
2. Delete or anonymize `leads`, `lead_events`, `calls`, `appointments`, and
   `conversations` rows for that person.
3. Keep the minimum audit record required by the brokerage/legal counsel.
4. Confirm deletion in backups according to the retention policy.

---

## 9. Security checklist

- [ ] `ALLOW_DEV_LOGIN=false` and `MOCK_MODE=false` in production.
- [ ] `STUDIO_API_KEY`, `AUTH_SECRET`, `N8N_ENCRYPTION_KEY`, DB passwords are
      random and stored in a password manager.
- [ ] Postgres, Redis, n8n, and Studio ports bind to `127.0.0.1`; only Caddy is
      public.
- [ ] n8n owner account has 2FA and a strong password.
- [ ] Caddy TLS is active; HTTP redirects to HTTPS.
- [ ] VPS firewall allows only 22 (restricted), 80, 443.
- [ ] Backups are encrypted at rest and copied off-box.
- [ ] Provider keys use least-privilege scopes and are rotated on offboarding.
- [ ] `studio/.env.local`, `.env`, and `backups/` are gitignored.

---

## 10. Go-live checklist

- [ ] All five client inputs from BUILD-PLAN §17 are answered (sides, market,
      MLS access, database size, brokerage rules).
- [ ] Postgres 17+ upgrade planned or completed for n8n 2.x support.
- [ ] Brokerage has approved the ad copy and disclosure format in writing.
- [ ] A2P 10DLC brand/campaign approved; Twilio number attached.
- [ ] Postiz accounts connected and a test post published to each platform.
- [ ] Vapi number provisioned; one test call listened to end-to-end.
- [ ] Quiet hours and DNC verified in the client's timezone.
- [ ] `MOCK_MODE=false`; one real lead → text → call → booking → report cycle.
- [ ] Weekly report recipients confirmed.
- [ ] A company in a Stripe country, and Stripe's written answer on what you sell.
- [ ] Terms, privacy pages and the consent texts on the enquiry page read by a lawyer.
- [ ] One website read for its voice, one campaign with live sources, and one enquiry
      through a tracked link, all with `MOCK_MODE=false`.
- [ ] Backup + restore drill completed.
- [ ] Incident contacts and escalation path written down.

---

## 11. Troubleshooting

| Symptom | Likely cause | Fix |
|---|---|---|
| `relation "clients" does not exist` | schema not applied / wrong search_path | `npm run db:reset`, check `DATABASE_URL` |
| `password authentication failed for user "app"` | volume initialized before `01-init.sh` | create role manually or use the `n8n` role |
| Studio health 503 | DB unreachable / env validation failed | `docker compose logs postgres`, check disk; `docker compose logs studio` for env errors |
| Login link never arrives | Resend key missing / `MOCK_MODE=false` | set `RESEND_API_KEY` or `ALLOW_DEV_LOGIN=true` temporarily |
| Forgot password | password unknown | on `/login` choose the forgotten-password link; it emails a link to set a new one |
| Studio 503 on every request | `MOCK_MODE=true` or `ALLOW_DEV_LOGIN=true` in production; missing `STUDIO_API_KEY` / `AUTH_SECRET` / provider keys | Set `MOCK_MODE=false`, `ALLOW_DEV_LOGIN=false`, and configure all required secrets |
| n8n task runner not running | `N8N_RUNNERS_AUTH_TOKEN` mismatch / `N8N_RUNNERS_MODE` not set | Check token matches on n8n + task runner; restart `n8n-task-runner` |
| Approve says compliance not passed | flags present | edit copy, save, re-check; never bypass |
| Video render fails | ffmpeg/font missing | rebuild Studio image; check `FONT_PATH` |
| n8n cannot reach Studio | wrong `STUDIO_URL` | use `http://studio:3000` inside Compose |
| 401 from Studio API | key mismatch | compare `STUDIO_API_KEY` in `.env` and n8n env |
| Caddy certificate error | DNS not pointed / port blocked | fix DNS, open 80/443, `docker compose restart caddy` |

---

## 12. Routine calendar

| When | What |
|---|---|
| Daily | Check approval queue, failed executions, spend |
| Weekly | Review report, prune failed renders, confirm backups ran |
| Monthly | Rotate any leaked keys, review compliance flags, check provider limits |
| Quarterly | Restore drill, dependency updates, broker compliance review |
| On offboarding | Revoke provider keys, remove users, export/delete client data |
