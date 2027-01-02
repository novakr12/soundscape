#!/usr/bin/env bash
# Helpers for locating the Soundscape backup folder and retention count.
# Source this file from another script: . scripts/backup-env.sh
# It only defines functions and sets nothing on load, so sourcing it is safe
# with `set -euo pipefail`.

# read_dotenv_var <env_file> <key>
# Print the value of the LAST matching KEY=... line in <env_file> without
# running the file as shell code. Blank lines and # comments are skipped, an
# optional leading `export ` is tolerated, whitespace around `=` is trimmed,
# and one layer of matching outer double or single quotes is removed.
# Prints nothing when the file, the key, or a value is missing.
read_dotenv_var() {
  local env_file="${1:-}"
  local key="${2:-}"
  local raw line trimmed name value found=""

  if [ -z "$env_file" ] || [ -z "$key" ] || [ ! -f "$env_file" ]; then
    return 0
  fi

  while IFS= read -r raw || [ -n "$raw" ]; do
    line="${raw%$'\r'}"
    trimmed="${line#"${line%%[![:space:]]*}"}"
    case "$trimmed" in
      "" | \#*) continue ;;
    esac
    case "$trimmed" in
      export[[:space:]]*)
        trimmed="${trimmed#export}"
        trimmed="${trimmed#"${trimmed%%[![:space:]]*}"}"
        ;;
    esac
    case "$trimmed" in
      *=*) ;;
      *) continue ;;
    esac
    name="${trimmed%%=*}"
    value="${trimmed#*=}"
    name="${name%"${name##*[![:space:]]}"}"
    value="${value#"${value%%[![:space:]]*}"}"
    case "$value" in
      \"*)
        local rest="${value#\"}"
        if [[ "$rest" == *\"* ]]; then
          local inner="${rest%%\"*}"
          local after="${rest#*\"}"
          after="${after#"${after%%[![:space:]]*}"}"
          if [ -z "$after" ] || [[ "$after" == \#* ]]; then
            value="$inner"
          fi
        fi
        ;;
      \'*)
        local rest="${value#\'}"
        if [[ "$rest" == *\'* ]]; then
          local inner="${rest%%\'*}"
          local after="${rest#*\'}"
          after="${after#"${after%%[![:space:]]*}"}"
          if [ -z "$after" ] || [[ "$after" == \#* ]]; then
            value="$inner"
          fi
        fi
        ;;
      *)
        case "$value" in
          \#*) value="" ;;
          *[[:space:]]\#*) value="${value%%[[:space:]]#*}" ;;
        esac
        value="${value%"${value##*[![:space:]]}"}"
        ;;
    esac
    if [ "$name" = "$key" ]; then
      found="$value"
    fi
  done < "$env_file"

  printf '%s' "$found"
}

# expand_backup_path <path> <base_dir>
# Expand a leading ~ or ~/ to $HOME and prefix <base_dir>/ when the path is
# not absolute. Prints the expanded path; prints nothing for an empty path.
expand_backup_path() {
  local path="${1:-}"
  local base_dir="${2:-}"

  [ -n "$path" ] || return 0

  case "$path" in
    "~") path="$HOME" ;;
    "~/"*) path="$HOME/${path#\~/}" ;;
  esac

  case "$path" in
    /*) ;;
    *) path="${base_dir:-$HOME}/$path" ;;
  esac

  printf '%s' "$path"
}

# resolve_backup_config <repo_dir> [cli_dir] [caller_pwd]
# Decide where backups go and how many to keep, then export BACKUP_DIR and KEEP.
#
# BACKUP_DIR precedence: cli_dir, exported BACKUP_DIR, BACKUP_DIR in
# <repo_dir>/.env, then $HOME/soundscape-backups.
# KEEP precedence: exported KEEP, exported BACKUP_KEEP, BACKUP_KEEP in
# <repo_dir>/.env, then 14.
resolve_backup_config() {
  local repo_dir="${1:-}"
  local cli_dir="${2:-}"
  local caller_pwd="${3:-$PWD}"
  local env_file dotenv_dir dotenv_keep

  env_file="$repo_dir/.env"
  dotenv_dir="$(read_dotenv_var "$env_file" BACKUP_DIR)"
  dotenv_keep="$(read_dotenv_var "$env_file" BACKUP_KEEP)"

  if [ -n "$cli_dir" ]; then
    BACKUP_DIR="$(expand_backup_path "$cli_dir" "$caller_pwd")"
  elif [ -n "${BACKUP_DIR:-}" ]; then
    BACKUP_DIR="$(expand_backup_path "$BACKUP_DIR" "$caller_pwd")"
  elif [ -n "$dotenv_dir" ]; then
    BACKUP_DIR="$(expand_backup_path "$dotenv_dir" "$repo_dir")"
  else
    BACKUP_DIR="$HOME/soundscape-backups"
  fi

  if [ -z "${KEEP:-}" ]; then
    if [ -n "${BACKUP_KEEP:-}" ]; then
      KEEP="$BACKUP_KEEP"
    elif [ -n "$dotenv_keep" ]; then
      KEEP="$dotenv_keep"
    else
      KEEP=14
    fi
  fi

  if [[ ! "$KEEP" =~ ^[0-9]+$ ]] || [ "$((10#$KEEP))" -lt 1 ]; then
    echo "BACKUP_KEEP/KEEP must be a whole number of at least 1 (got: $KEEP)" >&2
    return 1
  fi
  KEEP="$((10#$KEEP))"

  export BACKUP_DIR KEEP
}
