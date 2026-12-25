# Public API & webhooks

Base URL: `{APP_URL}/api/public/v1` · spec: `GET /api/public/v1/openapi` (OpenAPI 3.1) · auth: `Authorization: Bearer gk_…`
(create keys in **Settings → API keys & audit log**; only per-workspace keys work here, never the shared `STUDIO_API_KEY`).

| Scope | Allows |
|---|---|
| `read` | list/get agents, runs, pending approvals |
| `agents:run` | start and cancel runs |
| `approve` | approve/reject (acts as an `approver`; never admin/owner) |
| `usage:read` | `GET /usage` |

```bash
curl -X POST "$APP_URL/api/public/v1/agents/$AGENT_ID/runs" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -H "Idempotency-Key: order-1234" \
  -d '{"instruction":"Summarise this week\u0027s leads","dry_run":false}'
# 201 on first call, 200 + same run on a retry with the same Idempotency-Key
```

Lists use keyset pagination: `?limit=25&cursor=<next_cursor>`. Errors are `{"error":{"code","message"}}`;
`429` carries `Retry-After` (default 120 requests/min per key, `PUBLIC_API_RATE_PER_MIN`).

## Leads from your own website

When a campaign sends people to your own address, that address arrives with `studio_link=<code>`.
Keep the code and send it with the lead, and Results shows which post brought it. Call this from
your server, never from the page, with a key that has the `write` scope:

```bash
curl -X POST "$APP_URL/api/v1/leads" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" \
  -d '{"contact_name":"Sam","email":"sam@example.com","link":"m4yts98"}'
```

Without the code the visit is still counted, but the lead is not tied to a post.
The enquiry page Studio gives you does this by itself.

## Webhooks
Configure in **Settings → Webhooks** (https only). Events: `run.created`, `run.completed`, `approval.requested`, `approval.decided`, `test.ping`.

Each POST carries `X-Webhook-Id`, `X-Webhook-Timestamp`, `X-Webhook-Signature: v1=<hex>` where the hex is
`HMAC_SHA256(secret, timestamp + "." + rawBody)`. Reject timestamps older than 5 minutes. Delivery is at-least-once:
dedupe on the event `id`. Non-2xx and timeouts are retried (30s, 2m, 10m, 1h, 6h, 12h, 24h), then marked failed.

```js
const ok = crypto.timingSafeEqual(Buffer.from(sig), Buffer.from("v1=" + crypto.createHmac("sha256", secret).update(`${ts}.${raw}`).digest("hex")));
```
