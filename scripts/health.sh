#!/usr/bin/env bash
#
# health.sh — Quick health check for the running stack.
#
#   ./scripts/health.sh [BASE_URL]
#
set -euo pipefail

cd "$(dirname "$0")/.."

BASE="${1:-http://localhost:3000}"
BASE="${BASE%/}"

echo "=== Stack health ==="

echo -n "Docker Compose: "
if docker compose ps >/dev/null 2>&1; then
  echo "ok"
  docker compose ps --format "table {{.Name}}\t{{.Status}}"
else
  echo "down (docker daemon unreachable)"
fi

echo -n "Studio health: "
if code=$(curl -s -o /dev/null -w "%{http_code}" "$BASE/api/v1/health" 2>/dev/null); then
  if [[ "$code" == "200" ]]; then
    echo "ok ($code)"
    curl -sS "$BASE/api/v1/health" | python3 -m json.tool 2>/dev/null || true
  else
    echo "failed ($code)"
  fi
else
  echo "unreachable"
fi

echo -n "n8n health: "
if code=$(curl -s -o /dev/null -w "%{http_code}" "http://localhost:5678/healthz" 2>/dev/null); then
  if [[ "$code" == "200" ]]; then
    echo "ok ($code)"
  else
    echo "failed ($code)"
  fi
else
  echo "unreachable"
fi
