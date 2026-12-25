#!/usr/bin/env bash
#
# smoke.sh — API end-to-end smoke test against a running stack.
#
#   ./scripts/smoke.sh [BASE_URL] [API_KEY] [WORKSPACE_SLUG]
#
set -euo pipefail

cd "$(dirname "$0")/.."

BASE="${1:-http://localhost:3000}"
API_KEY="${2:-}"

if [[ -z "$API_KEY" && -f ".env" ]]; then
  API_KEY=$(grep '^STUDIO_API_KEY=' .env | cut -d= -f2- | tr -d '"' || echo "")
fi
API_KEY="${API_KEY:-change_me_studio_api_key}"
CLIENT="${3:-demo-agent}"

fail() {
  echo "FAIL: $*" >&2
  exit 1
}
ok() { echo "ok  $*"; }

HDR=(-H "x-api-key: $API_KEY")

api() {
  local method="$1" path="$2" body="${3:-}"
  # The shared key belongs to no workspace, so every call names one.
  if [[ "$path" == *\?* ]]; then path="$path&client=$CLIENT"; else path="$path?client=$CLIENT"; fi
  if [[ -n "$body" ]]; then
    curl -sS -X "$method" "${BASE}${path}" "${HDR[@]}" \
      -H "Content-Type: application/json" -d "$body"
  else
    curl -sS -X "$method" "${BASE}${path}" "${HDR[@]}"
  fi
}

echo "=== Smoke test ==="

# ── health ──
echo -n "[health] "
H=$(api GET /api/v1/health) || fail "health request failed"
echo "$H" | grep -q '"ok":true' || fail "health not ok: $H"
ok "service healthy"

# ── leads ──
echo -n "[leads list] "
LIST=$(api GET "/api/v1/leads?limit=5") || fail "leads list failed"
COUNT=$(echo "$LIST" | python3 -c "import sys,json; print(len(json.load(sys.stdin).get('leads',[])))" 2>/dev/null || echo 0)
[[ "$COUNT" -ge 1 ]] || fail "no seed leads"
ok "seed leads visible ($COUNT)"

STAMP=$(date +%H%M%S)
echo -n "[lead ingest + scoring] "
LEAD=$(api POST /api/v1/leads "{\"contact_name\":\"Smoke $STAMP\",\"email\":\"smoke.$STAMP@example.com\",\"phone\":\"+1512555$(printf '%04d' $((RANDOM % 10000)))\",\"source\":\"website\",\"city\":\"Austin\",\"notes\":\"Pre-approved, timeline 45 days.\",\"consent\":{\"channels\":[\"call\",\"sms\"],\"ai_calls\":true,\"wording\":\"I agree to automated calls and texts about my enquiry.\",\"source\":\"smoke test\"}}") || fail "lead ingest failed"
CREATED=$(echo "$LEAD" | python3 -c "import sys,json; print(json.load(sys.stdin).get('created',False))" 2>/dev/null || echo False)
[[ "$CREATED" == "True" ]] || fail "lead not created"
LEAD_ID=$(echo "$LEAD" | python3 -c "import sys,json; print(json.load(sys.stdin).get('lead',{}).get('id',''))" 2>/dev/null || echo "")
SCORE=$(echo "$LEAD" | python3 -c "import sys,json; print(json.load(sys.stdin).get('lead',{}).get('score',0))" 2>/dev/null || echo 0)
[[ "$SCORE" -ge 50 ]] || fail "lead score too low: $SCORE"
ok "lead created and scored ($SCORE)"

echo -n "[content ideate] "
IDEAS=$(api POST /api/v1/content '{"count":2}') || fail "content ideate failed"
IDEAS_COUNT=$(echo "$IDEAS" | python3 -c "import sys,json; print(json.load(sys.stdin).get('count',0))" 2>/dev/null || echo 0)
[[ "$IDEAS_COUNT" -eq 2 ]] || fail "expected 2 ideas"
IDEA_ID=$(echo "$IDEAS" | python3 -c "import sys,json; print(json.load(sys.stdin).get('items',[{}])[0].get('id',''))" 2>/dev/null || echo "")
ok "2 ideas drafted"

echo -n "[content produce] "
PRODUCED=$(api POST "/api/v1/content/$IDEA_ID/produce" '{}') || fail "content produce failed"
CAPTION_LEN=$(echo "$PRODUCED" | python3 -c "import sys,json; print(len(json.load(sys.stdin).get('item',{}).get('caption','')))" 2>/dev/null || echo 0)
COMPLIANCE=$(echo "$PRODUCED" | python3 -c "import sys,json; print(json.load(sys.stdin).get('item',{}).get('compliance_jsonb',{}).get('passed',False))" 2>/dev/null || echo False)
[[ "$CAPTION_LEN" -gt 40 ]] || fail "caption too short"
[[ "$COMPLIANCE" == "True" ]] || fail "compliance not passed"
ok "caption + compliance + media"

echo -n "[content approve] "
APPROVED=$(api POST "/api/v1/content/$IDEA_ID/approve" '{}') || fail "content approve failed"
POSTIZ_ID=$(echo "$APPROVED" | python3 -c "import sys,json; print(json.load(sys.stdin).get('postizId',''))" 2>/dev/null || echo "")
[[ -n "$POSTIZ_ID" ]] || fail "no postizId"
ok "post created via Postiz mock"

echo -n "[publish webhook] "
api POST /api/v1/publish/webhook "{\"postId\":\"$POSTIZ_ID\",\"status\":\"published\"}" >/dev/null || fail "publish webhook failed"
AFTER=$(api GET "/api/v1/content/$IDEA_ID") || fail "content fetch failed"
STATUS=$(echo "$AFTER" | python3 -c "import sys,json; print(json.load(sys.stdin).get('item',{}).get('status',''))" 2>/dev/null || echo "")
[[ "$STATUS" == "published" ]] || fail "status not published: $STATUS"
ok "status is published"

echo -n "[listing create] "
LISTING=$(api POST /api/v1/listings "{\"address\":\"Smoke $STAMP\",\"city\":\"Austin\",\"state\":\"TX\",\"zip\":\"78704\",\"price\":629000,\"beds\":4,\"baths\":2.5,\"sqft\":2450}") || fail "listing create failed"
LISTING_ID=$(echo "$LISTING" | python3 -c "import sys,json; print(json.load(sys.stdin).get('listing',{}).get('id',''))" 2>/dev/null || echo "")
[[ -n "$LISTING_ID" ]] || fail "no listing id"
ok "listing created"

echo -n "[listing kit] "
KIT=$(api POST "/api/v1/listings/$LISTING_ID/kit" '{}') || fail "listing kit failed"
VIDEO_URL=$(echo "$KIT" | python3 -c "import sys,json; print(json.load(sys.stdin).get('videoUrl',''))" 2>/dev/null || echo "")
[[ -n "$VIDEO_URL" ]] || fail "no videoUrl"
ok "video rendered: $VIDEO_URL"

echo -n "[call queue] "
QUEUE=$(api GET "/api/v1/leads/call-queue?limit=5") || fail "call queue failed"
ok "queue returned"

echo -n "[start AI call] "
CALL=$(api POST "/api/v1/leads/$LEAD_ID/call" '{}') || fail "start call failed"
PROVIDER_CALL_ID=$(echo "$CALL" | python3 -c "import sys,json; print(json.load(sys.stdin).get('providerCallId',''))" 2>/dev/null || echo "")
[[ -n "$PROVIDER_CALL_ID" ]] || fail "no providerCallId"
ok "call started"

echo -n "[Vapi tool: get_availability] "
TOOLS=$(api POST /api/v1/calls/webhook "{\"message\":{\"type\":\"tool-calls\",\"call\":{\"metadata\":{\"lead_id\":\"$LEAD_ID\"}},\"toolCallList\":[{\"id\":\"tc1\",\"function\":{\"name\":\"get_availability\",\"arguments\":\"{}\"}}]}}") || fail "tool call failed"
RESULTS_COUNT=$(echo "$TOOLS" | python3 -c "import sys,json; print(len(json.load(sys.stdin).get('results',[])))" 2>/dev/null || echo 0)
[[ "$RESULTS_COUNT" -eq 1 ]] || fail "expected 1 tool result"
ok "tool result returned"

echo -n "[Vapi tool: book_slot] "
SLOT=$(date -d '+3 days 14:00' +%Y-%m-%dT%H:%M:00 2>/dev/null || date -v+3d -v14H +%Y-%m-%dT%H:%M:00 2>/dev/null || echo "")
BOOKED=$(api POST /api/v1/calls/webhook "{\"message\":{\"type\":\"tool-calls\",\"call\":{\"metadata\":{\"lead_id\":\"$LEAD_ID\"}},\"toolCallList\":[{\"id\":\"tc2\",\"function\":{\"name\":\"book_slot\",\"arguments\":\"{\\\"slot_start\\\":\\\"$SLOT\\\",\\\"notes\\\":\\\"smoke test\\\"}\"}}]}}") || fail "book slot failed"
BOOKED_RESULT=$(echo "$BOOKED" | python3 -c "import sys,json; print(json.load(sys.stdin).get('results',[{}])[0].get('result',''))" 2>/dev/null || echo "")
echo "$BOOKED_RESULT" | grep -q "Booked" || fail "appointment not booked: $BOOKED_RESULT"
ok "appointment booked"

echo -n "[weekly report] "
REPORT=$(api GET /api/v1/reports/weekly) || fail "weekly report failed"
LEADS_TOTAL=$(echo "$REPORT" | python3 -c "import sys,json; print(json.load(sys.stdin).get('report',{}).get('leads_total',0))" 2>/dev/null || echo 0)
[[ "$LEADS_TOTAL" -ge 1 ]] || fail "no leads in report"
SENT=$(api POST /api/v1/reports/weekly "{\"to\":[\"owner@example.com\"]}") || fail "report send failed"
SENT_TO_COUNT=$(echo "$SENT" | python3 -c "import sys,json; print(len(json.load(sys.stdin).get('sent_to',[])))" 2>/dev/null || echo 0)
[[ "$SENT_TO_COUNT" -eq 1 ]] || fail "report not sent"
ok "report built and emailed (mock)"

echo ""
echo "All smoke checks passed."
