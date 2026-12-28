#!/usr/bin/env bash
set -euo pipefail

caller_pwd="$PWD"
cli_dir=""

usage() {
  cat <<'USAGE'
Usage: scripts/install-backup-timer.sh [backup-dir]

Install and start the nightly Soundscape backup systemd user timer.

Arguments:
  backup-dir       Folder to write backups into, fixed inside the systemd unit.
                   Leave it out to let scripts/backup.sh read BACKUP_DIR from
                   .env on every nightly run.
  --dir <path>     Same as the positional backup-dir argument.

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
        echo "scripts/install-backup-timer.sh: --dir needs a path" >&2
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
      echo "scripts/install-backup-timer.sh: unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
    *)
      if [ -n "$cli_dir" ]; then
        echo "scripts/install-backup-timer.sh: unexpected argument: $1" >&2
        usage >&2
        exit 2
      fi
      cli_dir="$1"
      shift
      ;;
  esac
done

repo="$(cd "$(dirname "$0")/.." && pwd)"
source "$repo/scripts/backup-env.sh"

# A CLI argument or an exported BACKUP_DIR pins the folder inside the systemd
# unit. Without either, the unit stays generic and scripts/backup.sh reads
# BACKUP_DIR from .env on every run, so editing .env is enough.
fixed_dir="$cli_dir"
if [ -z "$fixed_dir" ] && [ -n "${BACKUP_DIR:-}" ]; then
  fixed_dir="$BACKUP_DIR"
fi

resolve_backup_config "$repo" "$cli_dir" "$caller_pwd"

unit_env=""
if [ -n "$fixed_dir" ]; then
  # systemd reads Environment= values with shell-like quoting rules.
  escaped="${BACKUP_DIR//\\/\\\\}"
  escaped="${escaped//\"/\\\"}"
  unit_env="Environment=\"BACKUP_DIR=$escaped\""
fi

units="$HOME/.config/systemd/user"
mkdir -p "$units"

{
  cat <<UNIT
[Unit]
Description=Back up the Soundscape databases

[Service]
Type=oneshot
UNIT
  if [ -n "$unit_env" ]; then
    printf '%s\n' "$unit_env"
  fi
  printf 'ExecStart="%s/scripts/backup.sh"\n' "$repo"
} > "$units/soundscape-backup.service"

cat > "$units/soundscape-backup.timer" <<UNIT
[Unit]
Description=Back up Soundscape every night

[Timer]
OnCalendar=*-*-* 04:00:00
RandomizedDelaySec=15min
Persistent=true

[Install]
WantedBy=timers.target
UNIT

if [ -n "$fixed_dir" ]; then
  echo "Nightly backups will be written to $BACKUP_DIR (pinned in soundscape-backup.service; re-run without a folder argument to read BACKUP_DIR from .env)"
else
  echo "Nightly backups will be written to $BACKUP_DIR (edit BACKUP_DIR in .env to change)"
fi
systemctl --user daemon-reload
systemctl --user enable --now soundscape-backup.timer
loginctl enable-linger "$USER"
systemctl --user list-timers soundscape-backup.timer
