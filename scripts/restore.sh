#!/usr/bin/env bash
set -euo pipefail

archive="$(realpath "${1:?Usage: scripts/restore.sh <backup.tar.gz>}")"
cd "$(dirname "$0")/.."

files=(-f docker-compose.yml -f compose.prod.yml)
if [ -f compose.local.yml ]; then files+=(-f compose.local.yml); fi
compose() { docker compose "${files[@]}" "$@"; }
psql() { compose exec -T postgres psql -q -v ON_ERROR_STOP=1 -U soundscape -d postgres "$@"; }

work="$(mktemp -d)"
trap 'rm -rf "$work"; compose start postgres app > /dev/null 2>&1 || true' EXIT
tar -xzf "$archive" -C "$work"
if [ ! -f "$work/postgres/soundscape.dump" ]; then
  echo "$(basename "$archive") was made before Soundscape moved to PostgreSQL. Restore it with scripts/restore.sh from that version."
  exit 1
fi

read -r -p "This replaces all Soundscape data with $(basename "$archive"). Type 'restore' to continue: " answer
[ "$answer" = restore ] || { echo "Cancelled."; exit 1; }

echo "Stopping the app"
compose stop app

echo "PostgreSQL: loading the dump"
psql -c "DROP DATABASE IF EXISTS soundscape_old WITH (FORCE)" -c "DROP DATABASE IF EXISTS soundscape_new WITH (FORCE)" \
  -c "CREATE DATABASE soundscape_new"
if ! compose exec -T postgres pg_restore -U soundscape -d soundscape_new --no-owner --exit-on-error < "$work/postgres/soundscape.dump"; then
  psql -c "DROP DATABASE IF EXISTS soundscape_new WITH (FORCE)" || true
  echo "The backup could not be loaded. Your current data is unchanged." >&2
  exit 1
fi

echo "PostgreSQL: switching to the restored data"
psql -c "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = 'soundscape'" > /dev/null
psql --single-transaction -c "ALTER DATABASE soundscape RENAME TO soundscape_old" -c "ALTER DATABASE soundscape_new RENAME TO soundscape"

echo "Restore finished. The data from before is kept in the database soundscape_old until the next restore."
echo "To free its disk space: docker compose ${files[*]} exec postgres dropdb -U soundscape soundscape_old"
