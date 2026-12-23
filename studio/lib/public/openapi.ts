const err = { description: "Error", content: { "application/json": { schema: { $ref: "#/components/schemas/Error" } } } };
const page = (item: string) => ({ type: "object", properties: { data: { type: "array", items: { $ref: `#/components/schemas/${item}` } }, next_cursor: { type: ["string", "null"] } } });
const ok = (schema: object, description = "OK") => ({ description, content: { "application/json": { schema } } });
const pagingParams = [
  { name: "limit", in: "query", schema: { type: "integer", minimum: 1, maximum: 100, default: 25 } },
  { name: "cursor", in: "query", schema: { type: "string" }, description: "next_cursor from the previous page" },
];
const idParam = { name: "id", in: "path", required: true, schema: { type: "string", format: "uuid" } };

export function openApiSpec(baseUrl: string) {
  return {
    openapi: "3.1.0",
    info: { title: "Agent Platform API", version: "1.0.0", description: "Run managed agents, review approvals and read usage. Authenticate with a workspace API key: `Authorization: Bearer gk_…`. Webhooks are signed with HMAC-SHA256: header `X-Webhook-Signature: v1=hex(HMAC(secret, timestamp + \".\" + body))`, with `X-Webhook-Timestamp`." },
    servers: [{ url: `${baseUrl}/api/public/v1` }],
    security: [{ bearer: [] }],
    paths: {
      "/agents": { get: { summary: "List agents", description: "Scope: read", parameters: pagingParams, responses: { 200: ok(page("Agent")), 401: err } } },
      "/agents/{id}": { get: { summary: "Get an agent", description: "Scope: read", parameters: [idParam], responses: { 200: ok({ $ref: "#/components/schemas/Agent" }), 404: err } } },
      "/agents/{id}/runs": {
        post: {
          summary: "Start a run", description: "Scope: agents:run. Send `Idempotency-Key` to make retries safe: the same key returns the original run (200) instead of starting another (201).",
          parameters: [idParam, { name: "Idempotency-Key", in: "header", schema: { type: "string", maxLength: 200 } }],
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["instruction"], properties: { instruction: { type: "string", minLength: 3, maxLength: 10000 }, data: { description: "Untrusted context passed to the agent" }, dry_run: { type: "boolean", default: false } } } } } },
          responses: { 201: ok({ $ref: "#/components/schemas/Run" }, "Created"), 200: ok({ $ref: "#/components/schemas/Run" }, "Existing run for this idempotency key"), 402: err, 403: err, 409: err, 422: err, 429: err },
        },
      },
      "/runs": { get: { summary: "List runs", description: "Scope: read", parameters: [...pagingParams, { name: "status", in: "query", schema: { $ref: "#/components/schemas/RunStatus" } }, { name: "agent_id", in: "query", schema: { type: "string", format: "uuid" } }], responses: { 200: ok(page("Run")) } } },
      "/runs/{id}": { get: { summary: "Get a run with its steps", description: "Scope: read", parameters: [idParam], responses: { 200: ok({ $ref: "#/components/schemas/RunDetail" }), 404: err } } },
      "/runs/{id}/cancel": { post: { summary: "Cancel an open run", description: "Scope: agents:run", parameters: [idParam], responses: { 200: ok({ $ref: "#/components/schemas/Run" }), 404: err, 409: err } } },
      "/approvals": { get: { summary: "List pending approvals", description: "Scope: read", parameters: pagingParams, responses: { 200: ok(page("Approval")) } } },
      "/approvals/{id}/decision": {
        post: {
          summary: "Approve or reject", description: "Scope: approve. A key counts as an `approver`; requests that need admin/owner, or that policy bars the requester from approving, are refused.",
          parameters: [idParam],
          requestBody: { required: true, content: { "application/json": { schema: { type: "object", required: ["decision"], properties: { decision: { enum: ["approved", "rejected"] }, note: { type: "string", maxLength: 500 } } } } } },
          responses: { 200: ok({ type: "object", properties: { id: { type: "string" }, status: { type: "string" } } }), 403: err, 409: err },
        },
      },
      "/usage": { get: { summary: "Usage and limits for the current period", description: "Scope: usage:read", responses: { 200: ok({ $ref: "#/components/schemas/Usage" }) } } },
    },
    components: {
      securitySchemes: { bearer: { type: "http", scheme: "bearer" } },
      schemas: {
        Error: { type: "object", properties: { error: { type: "object", properties: { code: { type: "string" }, message: { type: "string" } } } } },
        RunStatus: { enum: ["QUEUED", "RUNNING", "AWAITING_APPROVAL", "SUCCEEDED", "FAILED", "CANCELED"] },
        Agent: { type: "object", properties: { id: { type: "string" }, name: { type: "string" }, description: { type: "string" }, autonomy: { enum: ["manual", "assisted", "auto"] }, status: { enum: ["active", "paused"] }, tools: { type: "array", items: { type: "string" } }, version: { type: "integer" } } },
        Run: { type: "object", properties: { id: { type: "string" }, agent_id: { type: "string" }, status: { $ref: "#/components/schemas/RunStatus" }, mode: { enum: ["live", "dry_run"] }, instruction: { type: "string" }, result: { type: "string" }, error: { type: "string" }, steps: { type: "integer" }, cost_usd: { type: "number" }, created_at: { type: "string", format: "date-time" }, finished_at: { type: ["string", "null"], format: "date-time" } } },
        RunDetail: { allOf: [{ $ref: "#/components/schemas/Run" }, { type: "object", properties: { timeline: { type: "array", items: { type: "object", properties: { kind: { type: "string" }, tool: { type: "string" }, status: { type: "string" }, message: { type: "string" }, created_at: { type: "string", format: "date-time" } } } } } }] },
        Approval: { type: "object", properties: { id: { type: "string" }, run_id: { type: "string" }, tool: { type: "string" }, risk_tier: { type: "string" }, summary: { type: "string" }, reasons: { type: "array", items: { type: "string" } }, required_role: { type: "string" }, created_at: { type: "string", format: "date-time" }, expires_at: { type: ["string", "null"] } } },
        Usage: { type: "object", properties: { plan: { type: "string" }, period_start: { type: "string" }, credits_used: { type: "number" }, credits_included: { type: "number" }, overage_credits: { type: "number" }, runs_this_period: { type: "integer" }, limits: { type: "object" } } },
      },
    },
    "x-webhooks": { events: ["run.created", "run.completed", "approval.requested", "approval.decided", "test.ping"], envelope: { id: "uuid", type: "string", created_at: "ISO-8601", data: "object" }, delivery: "at-least-once; dedupe on `id`; 2xx = success; retried with backoff for ~2 days" },
  };
}
