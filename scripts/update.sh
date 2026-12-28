#!/usr/bin/env bash
set -euo pipefail

caller_pwd="$PWD"
repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"
source scripts/logo.sh
source "$repo/scripts/backup-env.sh"
resolve_backup_config "$repo" "" "$caller_pwd"

files=(-f docker-compose.yml -f compose.prod.yml)
if [ -f compose.local.yml ]; then files+=(-f compose.local.yml); fi
compose() { docker compose "${files[@]}" "$@"; }

if [ -n "$(compose ps --quiet --status running postgres)" ]; then
  BACKUP_DIR="$BACKUP_DIR/before-update" KEEP=3 scripts/backup.sh
else
  echo "PostgreSQL isn't running, so there is no backup before this update"
fi

echo "Getting the latest code"
git pull --ff-only

start_logo
say "Building and restarting"
compose up -d --build --remove-orphans

say "Waiting for Soundscape to answer"
for _ in $(seq 1 60); do
  if curl -fsS -o /dev/null --max-time 5 http://127.0.0.1:3000/health; then
    docker image prune -f > /dev/null
    if [ -n "$painter" ]; then
      stop_logo "Up to date and running"
    else
      echo "Soundscape is up to date and running ($(git log -1 --format='%h %s'))"
    fi
    exit 0
  fi
  sleep 3
done

stop_logo
echo "Soundscape did not come up in 3 minutes. Recent log lines:"
compose logs --tail 40 app
exit 1
