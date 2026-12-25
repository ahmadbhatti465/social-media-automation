#!/usr/bin/env bash
#
# migrate-postgres.sh — Migrate Postgres 16 → 17 for production.
#
# n8n 2.x officially supports Postgres 17+; Postgres 16 is compatibility-only.
# A major-version upgrade requires pg_dump / pg_restore. This script:
#
#   1. Stops the stack.
#   2. Dumps the Postgres 16 database to a custom-format file.
#   3. Recreates the Postgres data volume (16 → 17 are incompatible).
#   4. Brings Postgres 17 up.
#   5. Restores the dump into the new database.
#   6. Restarts the rest of the stack.
#
# Run from the repo root:
#   ./scripts/migrate-postgres.sh
#
set -euo pipefail

cd "$(dirname "$0")/.."

if [[ ! -f ".env" ]]; then
  echo ".env is missing. Run ./scripts/bootstrap.sh first." >&2
  exit 1
fi

# shellcheck disable=SC1091
source <(grep -E '^[A-Z0-9_]+=' .env | sed 's/#.*//' | sed 's/ = /=/g' | grep -v '^$')

PROJECT="${COMPOSE_PROJECT_NAME:-rea}"
DB_USER="${POSTGRES_USER:-n8n}"
DB_PASSWORD="${POSTGRES_PASSWORD}"
DB_NAME="${POSTGRES_DB:-n8n}"

BACKUP_DIR="backups/migrate-$(date +%Y%m%d-%H%M%S)"
mkdir -p "$BACKUP_DIR"

echo "=== Postgres 16 → 17 migration ==="
echo "Backup dir: $BACKUP_DIR"

# ── 1. Stop the stack ───────────────────────────────────────────────────────
echo "[1/6] Stopping stack..."
docker compose stop studio n8n n8n-worker n8n-task-runner 2>/dev/null || true

# ── 2. Dump database ────────────────────────────────────────────────────────
echo "[2/6] Dumping Postgres database..."
DUMP_FILE="$BACKUP_DIR/pre-upgrade.dump"
docker compose exec -T postgres pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc -f "/tmp/pre-upgrade.dump"
PG_ID=$(docker compose ps -q postgres)
docker cp "${PG_ID}:/tmp/pre-upgrade.dump" "$DUMP_FILE"
docker compose exec -T postgres rm -f /tmp/pre-upgrade.dump >/dev/null 2>&1 || true

# Validate header.
HEADER=$(head -c 5 "$DUMP_FILE" 2>/dev/null || true)
if [[ "$HEADER" != "PGDMP" ]]; then
  echo "Dump is not a valid PGDMP archive. Aborting." >&2
  exit 1
fi
echo "      Dump written: $DUMP_FILE"

# ── 3. Remove Postgres container and volume ─────────────────────────────────
echo "[3/6] Removing Postgres container and data volume..."
docker compose stop postgres 2>/dev/null || true
docker compose rm -fv postgres 2>/dev/null || true
docker volume rm "${PROJECT}_pgdata" 2>/dev/null || true
echo "      Volume removed (Postgres 16 data discarded; restore from dump below)"

# ── 4. Start Postgres 17 ────────────────────────────────────────────────────
echo "[4/6] Starting Postgres 17..."
docker compose up -d postgres
for i in $(seq 1 90); do
  if docker compose exec -T postgres pg_isready -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done
if ! docker compose exec -T postgres pg_isready -h 127.0.0.1 -U "$DB_USER" -d "$DB_NAME" >/dev/null 2>&1; then
  echo "Postgres 17 did not become ready" >&2
  docker compose logs postgres
  exit 1
fi
echo "      Postgres 17 ready"

# ── 5. Restore dump ─────────────────────────────────────────────────────────
echo "[5/6] Restoring database dump..."
docker cp "$DUMP_FILE" "${PG_ID}:/tmp/restore.dump"
docker compose exec -T postgres pg_restore -U "$DB_USER" -d "$DB_NAME" --clean --if-exists -v /tmp/restore.dump
docker compose exec -T postgres rm -f /tmp/restore.dump >/dev/null 2>&1 || true
echo "      Restore complete"

# ── 6. Restart stack ────────────────────────────────────────────────────────
echo "[6/6] Restarting stack..."
docker compose up -d

echo ""
echo "Migration complete."
echo "  Dump preserved at: $DUMP_FILE"
echo "  Verify: docker compose exec -T postgres psql -U $DB_USER -d $DB_NAME -c '\dt app.*'"
echo "  Then run: ./scripts/smoke.sh"
