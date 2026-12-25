# n8n workflows

Exported JSON, versioned in git. n8n is optional: it relays webhooks from outside
tools to the Studio API, which makes every business decision.

Scheduled work (ideas, production, scoring, calls, reports, competitors,
win-back emails) is **not** here. The Studio worker runs it for each workspace, in
that workspace's time zone; customers turn it on under Settings → Automation.
If an older install still has workflows 01, 02, 03, 08, 10, 14, 15 or 26,
deactivate them in n8n. They name no workspace, so Studio now refuses their calls.

## Import

First start the stack, then import every file:

```powershell
docker compose up -d n8n n8n-worker n8n-task-runner
docker compose exec n8n n8n import:workflow --separate --input=/workflows
```

The folder is mounted read-only at `/workflows`. Re-importing creates new
workflow rows, so import once on a fresh install (or delete the old ones
first).

Open http://localhost:5678, review each workflow, and toggle **Active** when
you are ready. They ship inactive on purpose.

## What talks to what

```
webhook ─────────► workflow ──► Studio API (http://studio:3000/api/v1)
                                   x-api-key: $env.STUDIO_API_KEY
```

The workflows read `STUDIO_URL` and `STUDIO_API_KEY` from the environment
(configured in `docker-compose.yml`). No n8n credentials are stored in the
JSON, so the exports are safe to commit.

Every call names its workspace: put `"client": "<slug>"` in the webhook body.
`DEFAULT_CLIENT_SLUG` fills it in on an install with one customer; with several,
leave it empty so an unnamed webhook is refused instead of landing in the wrong
workspace.

## Workflows

| File | Trigger | Does |
|---|---|---|
| `04-approval-dispatch.json` | Webhook | Approves or rejects a content item |
| `05-publish-sync.json` | Postiz webhook | Marks a post published |
| `11-call-processing.json` | Vapi webhook | Relays tool calls and end-of-call reports |
| `13-ops-error.json` | Error Trigger | Posts failures to `OPS_ALERT_WEBHOOK` |
| `20-speed-to-lead.json` | `POST /webhook/speed-to-lead` | Ingests, scores, texts and calls a hot lead |
| `23-listing-kit.json` | `POST /webhook/listing-launch` | Creates a listing and renders its kit |
| `28-compliance-gate.json` | Webhook | Checks copy and rejects what is flagged |

## Wiring the outside world

- **Lead sources** (Zillow, Facebook, website forms): point them at
  `http://<host>:5678/webhook/speed-to-lead` with the lead JSON, or straight
  at Studio's `POST /api/v1/leads` with the API key.
- **Vapi**: set the server URL to
  `https://<n8n-host>/webhook/vapi` (this workflow), or directly to
  `https://<studio-host>/api/v1/calls/webhook`. If you use the relay, keep
  retries on.
- **Postiz**: set the webhook URL to `https://<n8n-host>/webhook/postiz`.
- **Cal.com**: bookings made by the caller go through Studio's tool handler;
  the Cal.com webhook can be added later for round-trip sync.

## Health

`GET /api/v1/health` on the Studio returns database status and queue counts.
n8n's own healthcheck uses it indirectly through the compose healthcheck.
