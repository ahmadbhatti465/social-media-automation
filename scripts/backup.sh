#!/usr/bin/env bash
#
# backup.sh — Production backup for the Real Estate Automation stack.
#
# Writes a timestamped folder under backups/:
#   postgres.dump    — pg_dump -Fc (n8n + app schema)
#   media.tar.gz     — media volume archive
#   n8n-workflows/   — exported workflow JSON (best effort)
#   manifest.txt     — versions, sizes, SHA-256 hashes
#
# Retention: keeps the newest KEEP_COUNT folders (default 14).
#
set -euo pipefail

cd "$(dirname "$0")/.."

OUT_ROOT="backups"
KEEP_COUNT=14
SKIP_MEDIA=0
SKIP_WORKFLOWS=0

while [[ $# -gt 0 ]]; do
  case "$1" in
    --out-root) OUT_ROOT="$2"; shift 2 ;;
    --keep)     KEEP_COUNT="$2"; shift 2 ;;
    --skip-media)   SKIP_MEDIA=1; shift ;;
    --skip-workflows) SKIP_WORKFLOWS=1; shift ;;
    *) echo "Unknown option: $1" >&2; exit 2 ;;
  esac
done

if [[ ! -f ".env" ]]; then
  echo ".env is missing. Run ./scripts/bootstrap.sh first." >&2
  exit 1
fi

# shellcheck disable=SC1091
source <(grep -E '^[A-Z0-9_]+=' .env | sed 's/#.*//' | sed 's/ = /=/g' | grep -v '^$')

PROJECT="${COMPOSE_PROJECT_NAME:-rea}"
DB_USER="${POSTGRES_USER:-n8n}"
DB_NAME="${POSTGRES_DB:-n8n}"
STAMP=$(date +%Y%m%d-%H%M%S)

mkdir -p "$OUT_ROOT"
DEST="$OUT_ROOT/$STAMP"
mkdir -p "$DEST"
DEST_ABS=$(realpath "$DEST")

echo "=== Backup $STAMP ==="
echo "Target: $DEST_ABS"

# ── 1. Postgres ─────────────────────────────────────────────────────────────
echo "[1/3] Dumping Postgres..."
PG_ID=$(docker compose ps -q postgres 2>/dev/null || true)
if [[ -z "$PG_ID" ]]; then
  echo "postgres container is not running" >&2
  exit 1
fi

REMOTE_DUMP="/tmp/rea-backup-$STAMP.dump"
docker compose exec -T postgres pg_dump -U "$DB_USER" -d "$DB_NAME" -Fc -f "$REMOTE_DUMP"
docker cp "${PG_ID}:$REMOTE_DUMP" "$DEST/postgres.dump"
docker compose exec -T postgres rm -f "$REMOTE_DUMP" >/dev/null 2>&1 || true

# Validate PGDMP header.
HEADER=$(head -c 5 "$DEST/postgres.dump" 2>/dev/null || true)
if [[ "$HEADER" != "PGDMP" ]]; then
  echo "postgres.dump is not a valid custom-format archive" >&2
  exit 1
fi
DUMP_SIZE=$(du -m "$DEST/postgres.dump" | cut -f1)
echo "      postgres.dump (${DUMP_SIZE} MB)"

# ── 2. Media ────────────────────────────────────────────────────────────────
if [[ $SKIP_MEDIA -eq 0 ]]; then
  echo "[2/3] Archiving media..."
  MEDIA_PATH="$DEST/media.tar.gz"
  STUDIO_ID=$(docker compose ps -q studio 2>/dev/null || true)
  MEDIA_OK=0

  if [[ -n "$STUDIO_ID" ]]; then
    REMOTE_MEDIA="/tmp/rea-media-$STAMP.tar.gz"
    if docker compose exec -T studio tar czf "$REMOTE_MEDIA" -C /app/media . >/dev/null 2>&1; then
      docker cp "${STUDIO_ID}:$REMOTE_MEDIA" "$MEDIA_PATH"
      if [[ $? -eq 0 ]]; then MEDIA_OK=1; fi
      docker exec "$STUDIO_ID" rm -f "$REMOTE_MEDIA" >/dev/null 2>&1 || true
    fi
  fi

  if [[ $MEDIA_OK -eq 0 ]]; then
    VOLUME=$(docker volume ls -q \
      --filter "label=com.docker.compose.project=$PROJECT" \
      --filter "label=com.docker.compose.volume=media" 2>/dev/null | head -1 || true)
    if [[ -z "$VOLUME" ]]; then
      echo "      media volume not found (no media yet)"
    else
      docker run --rm --user root \
        -v "${VOLUME}:/data:ro" \
        -v "${DEST_ABS}:/backup" \
        alpine sh -c "tar czf /backup/media.tar.gz -C /data ."
      MEDIA_OK=1
    fi
  fi

  if [[ $MEDIA_OK -eq 1 && -f "$MEDIA_PATH" ]]; then
    MEDIA_SIZE=$(du -m "$MEDIA_PATH" | cut -f1)
    echo "      media.tar.gz (${MEDIA_SIZE} MB)"
  else
    echo "      media archive skipped"
  fi
else
  echo "[2/3] Skipping media (--skip-media)"
fi

# ── 3. n8n workflows ────────────────────────────────────────────────────────
if [[ $SKIP_WORKFLOWS -eq 0 ]]; then
  echo "[3/3] Exporting n8n workflows..."
  WF_DIR="$DEST/n8n-workflows"
  mkdir -p "$WF_DIR"
  N8N_ID=$(docker compose ps -q n8n 2>/dev/null || true)
  EXPORTED=0

  if [[ -n "$N8N_ID" ]]; then
    REMOTE_WF="/tmp/rea-workflows-$STAMP"
    docker compose exec -T n8n sh -c "rm -rf $REMOTE_WF && mkdir -p $REMOTE_WF && n8n export:workflow --all --separate --output=$REMOTE_WF" >/dev/null 2>&1 || true
    if docker cp "${N8N_ID}:$REMOTE_WF/." "$WF_DIR" >/dev/null 2>&1; then
      EXPORTED=1
      docker exec "$N8N_ID" rm -rf "$REMOTE_WF" >/dev/null 2>&1 || true
    fi
  fi

  if [[ $EXPORTED -eq 0 ]]; then
    cp n8n/workflows/*.json "$WF_DIR/"
    echo "      n8n unavailable; copied repo workflow JSON"
  else
    WF_COUNT=$(ls -1 "$WF_DIR"/*.json 2>/dev/null | wc -l)
    echo "      n8n-workflows/ ($WF_COUNT files)"
  fi
else
  echo "[3/3] Skipping workflow export (--skip-workflows)"
fi

# ── Manifest ────────────────────────────────────────────────────────────────
GIT_HEAD=$(git rev-parse --short HEAD 2>/dev/null || echo unknown)
MANIFEST="$DEST/manifest.txt"
{
  echo "created_utc=$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  echo "host=$(hostname)"
  echo "project=$PROJECT"
  echo "git_head=$GIT_HEAD"
  echo "postgres_user=$DB_USER"
  echo "postgres_db=$DB_NAME"
  echo ""
  echo "files:"
  while IFS= read -r -d '' file; do
    REL="${file#$DEST_ABS/}"
    HASH=$(sha256sum "$file" | cut -d' ' -f1)
    SIZE=$(stat -c%s "$file")
    echo "$HASH  $SIZE  $REL"
  done < <(find "$DEST" -type f -print0 | sort -z)
} > "$MANIFEST"

# ── Retention ───────────────────────────────────────────────────────────────
mapfile -t BACKUPS < <(ls -1d "$OUT_ROOT"/[0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]-* 2>/dev/null | sort -r)
REMOVE_COUNT=$(( ${#BACKUPS[@]} - KEEP_COUNT ))
if [[ $REMOVE_COUNT -gt 0 ]]; then
  for old in "${BACKUPS[@]:$KEEP_COUNT}"; do
    echo "Pruned $(basename "$old")"
    rm -rf "$old"
  done
fi

TOTAL_MB=$(du -m "$DEST" | cut -f1)
echo ""
echo "Backup complete: $DEST_ABS ($TOTAL_MB MB)"
echo "Copy this folder off the machine. An untested backup is a rumor."
