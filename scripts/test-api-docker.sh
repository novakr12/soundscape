#!/usr/bin/env bash
set -euo pipefail

if command -v docker >/dev/null 2>&1; then
  RUNTIME=docker
elif command -v podman >/dev/null 2>&1; then
  RUNTIME=podman
else
  echo "Neither docker nor podman is installed." >&2
  exit 1
fi

CONTAINER_NAME="soundscape-api-test-$$"
HOST_PORT="${POSTGRES_TEST_PORT:-$(node -e '
  const net = require("node:net");
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => {
    console.log(server.address().port);
    server.close();
  });
')}"
APP_PORT="${APP_TEST_PORT:-$(node -e '
  const net = require("node:net");
  const server = net.createServer();
  server.listen(0, "127.0.0.1", () => {
    console.log(server.address().port);
    server.close();
  });
')}"
APP_PID=""
APP_LOG="$(mktemp)"

cleanup() {
  if [[ -n "$APP_PID" ]] && kill -0 "$APP_PID" 2>/dev/null; then
    kill "$APP_PID" 2>/dev/null || true
    wait "$APP_PID" 2>/dev/null || true
  fi
  "$RUNTIME" rm -f "$CONTAINER_NAME" >/dev/null 2>&1 || true
  rm -f "$APP_LOG"
}
trap cleanup EXIT

"$RUNTIME" run -d --rm \
  --name "$CONTAINER_NAME" \
  -p "127.0.0.1:${HOST_PORT}:5432" \
  -e POSTGRES_USER=soundscape \
  -e POSTGRES_PASSWORD=soundscape \
  -e POSTGRES_DB=soundscape \
  postgres:17-alpine >/dev/null

echo "Waiting for Postgres container on 127.0.0.1:${HOST_PORT}..."
for _ in $(seq 1 40); do
  if "$RUNTIME" exec "$CONTAINER_NAME" pg_isready -U soundscape -d soundscape >/dev/null 2>&1; then
    break
  fi
  sleep 0.5
done

if ! "$RUNTIME" exec "$CONTAINER_NAME" pg_isready -U soundscape -d soundscape >/dev/null 2>&1; then
  echo "Postgres container did not become ready in time." >&2
  exit 1
fi

export DATABASE_URL="postgres://soundscape:soundscape@127.0.0.1:${HOST_PORT}/soundscape"
export AUTH_SECRET="local-api-test-secret-not-for-production"
export LASTFM_API_KEY="local-api-test-key"
export LASTFM_SHARED_SECRET="local-api-test-secret"
export BASE_URL="http://127.0.0.1:${APP_PORT}"

npm run db:init
npm run build
./node_modules/.bin/next start -p "$APP_PORT" >"$APP_LOG" 2>&1 &
APP_PID=$!

for _ in $(seq 1 40); do
  if curl -sf -o /dev/null "${BASE_URL}/1/validate-token?token=ping"; then
    break
  fi
  sleep 0.5
done

if ! curl -sf -o /dev/null "${BASE_URL}/1/validate-token?token=ping"; then
  cat "$APP_LOG" >&2
  exit 1
fi

npm run test:api
