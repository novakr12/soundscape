#!/usr/bin/env bash
set -euo pipefail
umask 077

caller_pwd="$PWD"
cli_dir=""

usage() {
  cat <<'USAGE'
Usage: scripts/backup.sh [backup-dir]

Back up the Soundscape PostgreSQL database and delete backups that are beyond
the keep count.

Arguments:
  backup-dir       Folder to write the backup into (optional). Relative paths
                   are resolved against the current directory.
  --dir <path>     Same as the positional backup-dir argument.

Environment (.env or environment variables):
  BACKUP_DIR       Backup folder, defaults to ~/soundscape-backups.
  BACKUP_KEEP      How many backups to keep, defaults to 14.
  KEEP             Same as BACKUP_KEEP, takes precedence.

Options:
  -h, --help       Show this help and exit.
USAGE
}

while [ "$#" -gt 0 ]; do
  case "$1" in
    -h|--help)
      usage
      exit 0
      ;;
    --dir)
      if [ "$#" -lt 2 ]; then
        echo "scripts/backup.sh: --dir needs a path" >&2
        usage >&2
        exit 2
      fi
      cli_dir="$2"
      shift 2
      ;;
    --dir=*)
      cli_dir="${1#--dir=}"
      shift
      ;;
    -*)
      echo "scripts/backup.sh: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [ -n "$cli_dir" ]; then
        echo "scripts/backup.sh: unexpected argument: $1" >&2
        usage >&2
        exit 2
      fi
      cli_dir="$1"
      shift
      ;;
  esac
done

repo="$(cd "$(dirname "$0")/.." && pwd)"
cd "$repo"
source "$repo/scripts/backup-env.sh"
resolve_backup_config "$repo" "$cli_dir" "$caller_pwd"

files=(-f docker-compose.yml -f compose.prod.yml)
if [ -f compose.local.yml ]; then files+=(-f compose.local.yml); fi
compose() { docker compose "${files[@]}" "$@"; }

stamp="$(date +%Y-%m-%d_%H%M%S)"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT
mkdir -p "$BACKUP_DIR" "$work/postgres"

echo "PostgreSQL: dumping the database"
compose exec -T postgres pg_dump -U soundscape -d soundscape --format=custom > "$work/postgres/soundscape.dump"

archive="$BACKUP_DIR/soundscape-$stamp.tar.gz"
tar -czf "$archive" -C "$work" postgres
mapfile -t old_backups < <(ls -1t -- "$BACKUP_DIR"/soundscape-*.tar.gz | tail -n +"$((KEEP + 1))")
if (( ${#old_backups[@]} > 0 )); then
  rm -f -- "${old_backups[@]}"
fi
last="$(date -u +%Y-%m-%dT%H:%M:%SZ)|$(basename "$archive")|$(du -h "$archive" | cut -f1)"
compose exec -T postgres psql -q -U soundscape -d soundscape -c \
  "INSERT INTO kv (key, value) VALUES ('backup:last', to_jsonb('$last'::text)) ON CONFLICT (key) DO UPDATE SET value = excluded.value" \
  > /dev/null || true
echo "Backup written to $archive ($(du -h "$archive" | cut -f1))"
echo "Also keep AUTH_SECRET from .env, it isn't in the backup. Without it, saved server logins have to be entered again."
