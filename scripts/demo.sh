#!/usr/bin/env bash
#
# demo.sh — Load demo data into the stack.
#
#   ./scripts/demo.sh        # load demo rows if the database is empty
#   ./scripts/demo.sh --reset # rebuild schema + reload demo data
#   ./scripts/demo.sh --start # also start Studio in Docker
#
set -euo pipefail

cd "$(dirname "$0")/.."

RESET=0
START=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --reset) RESET=1; shift ;;
    --start) START=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

echo "=== Demo data ==="

if [[ ! -f ".env" ]]; then
  echo ".env is missing. Run ./scripts/bootstrap.sh first." >&2
  exit 1
fi

# shellcheck disable=SC1091
source <(grep -E '^[A-Z0-9_]+=' .env | sed 's/#.*//' | sed 's/ = /=/g' | grep -v '^$')

DB_USER="${POSTGRES_USER:-n8n}"
DB_NAME="${POSTGRES_DB:-n8n}"
APP_URL="${APP_URL:-http://localhost:3000}"
APP_URL="${APP_URL%/}"

docker compose up -d postgres redis
for i in $(seq 1 60); do
  if docker compose exec -T postgres pg_isready -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

# A failed query stops the script here: db:reset drops the schema, so never guess.
schema_ready=$(docker compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -t -A \
  -c "SELECT to_regclass('app.clients') IS NOT NULL" | tr -d '[:space:]')

if [[ $RESET -eq 1 || "$schema_ready" == "f" ]]; then
  echo "Rebuilding schema and loading demo data..."
  (cd studio && npm run db:reset)
else
  content_count=$(docker compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -t -A \
    -c "SELECT count(*) FROM app.content_items" | tr -d ' ')
  lead_count=$(docker compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -t -A \
    -c "SELECT count(*) FROM app.leads" | tr -d ' ')

  if [[ "${content_count:-0}" -eq 0 && "${lead_count:-0}" -eq 0 ]]; then
    echo "Database is empty - applying base seed + demo rows..."
    docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" < studio/db/seed.sql
    docker compose exec -T postgres psql -v ON_ERROR_STOP=1 -U "$DB_USER" -d "$DB_NAME" < studio/db/demo.sql
  else
    echo "Existing data found - leaving it alone."
    echo "Use ./scripts/demo.sh --reset to rebuild the demo database."
  fi
fi

# db:reset only loads the baseline schema; billing, RLS etc. live in db/migrations.
(cd studio && npm run db:migrate)

counts=$(docker compose exec -T postgres psql -U "$DB_USER" -d "$DB_NAME" -t -A \
  -c "SELECT
    (SELECT count(*) FROM app.clients) || ' clients, ' ||
    (SELECT count(*) FROM app.users) || ' users, ' ||
    (SELECT count(*) FROM app.content_items) || ' content items, ' ||
    (SELECT count(*) FROM app.leads) || ' leads, ' ||
    (SELECT count(*) FROM app.appointments) || ' appointments'")
echo "Data: $counts"

if [[ $START -eq 1 ]]; then
  echo "Starting Studio in Docker..."
  docker compose up -d --build studio
  for i in $(seq 1 150); do
    if curl -fsS "$APP_URL/api/v1/health" >/dev/null 2>&1; then
      break
    fi
    sleep 2
  done
  echo "Studio healthy at $APP_URL"
fi

echo ""
echo "Demo accounts (passwordless):"
echo "  ${DEV_LOGIN_EMAIL:-owner@example.com}   owner - sees every client"
echo "  agent@example.com                         client user - scoped to demo-agent"
echo "  Mock mode: ${MOCK_MODE:-true}"
echo ""
echo "  Studio: $APP_URL"
echo "  Login:  $APP_URL/login"
