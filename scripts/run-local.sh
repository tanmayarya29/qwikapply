#!/usr/bin/env bash
# Sets up and runs the whole app on this computer: ./scripts/run-local.sh   (stop it with ./scripts/run-local.sh stop)
# Safe to run again: it keeps the settings, the database and the files from the last time.
set -euo pipefail
cd "$(dirname "$0")/.."
RUN=.local; mkdir -p "$RUN"
COMPOSE=(docker compose --env-file "$RUN/services.env" -f docker-compose.local.yml)

fail() { echo "✗ $1" >&2; exit 1; }
stop_app() {
  local part pid waiting=""
  for part in api web; do
    pid=$(cat "$RUN/$part.pid" 2>/dev/null || true)
    [ -n "$pid" ] || continue
    # Only our own process, never another one that now has the same number.
    if ps -o command= -p "$pid" 2>/dev/null | grep -q 'dist/main\|next'; then kill "$pid" 2>/dev/null || true; waiting="$waiting $pid"; fi
  done
  # The API finishes what it is doing first. Starting before it is gone would find its port busy and move to another.
  for pid in $waiting; do
    for _ in $(seq 60); do kill -0 "$pid" 2>/dev/null || break; sleep 0.5; done
    if kill -0 "$pid" 2>/dev/null; then fail "The running app (process $pid) has not stopped after 30 seconds. Try again in a minute"; fi
  done
  for part in api web; do : > "$RUN/$part.pid"; done
}
if [ "${1:-}" = stop ]; then
  stop_app
  if [ -f "$RUN/services.env" ]; then "${COMPOSE[@]}" stop; fi
  echo "Stopped. Your data is kept."; exit 0
fi

command -v node >/dev/null || fail "Node.js 22 or newer is needed: https://nodejs.org"
[ "$(node -p 'process.versions.node.split(".")[0]')" -ge 22 ] || fail "Node.js 22 or newer is needed; this is $(node -v)"
docker info >/dev/null 2>&1 || fail "Docker isn't running. Open Docker Desktop, then run this again"

stop_app
free_port() { for p in "$@"; do if ! nc -z 127.0.0.1 "$p" >/dev/null 2>&1; then echo "$p"; return; fi; done; return 1; }
# The browser extension is allowed to talk to these two only.
API_PORT=$(free_port 3001 4000) || fail "Ports 3001 and 4000 are both in use"
WEB_PORT=$(free_port 3000 3100 3200) || fail "Ports 3000, 3100 and 3200 are all in use"

umask 077
secret() { node -e 'console.log(require("crypto").randomBytes(32).toString("hex"))'; }
[ -f "$RUN/services.env" ] || printf 'LOCAL_DB_PASSWORD=%s\nLOCAL_FILES_PASSWORD=%s\n' "$(secret)" "$(secret)" > "$RUN/services.env"
. "$RUN/services.env"
[ -f .env ] || cat > .env <<ENV
JWT_SECRET=$(secret)
ENCRYPTION_KEY=$(secret)
JWT_EXPIRES_IN=7d
NODE_ENV=development
BROWSER_HEADLESS=true
ENV
export DATABASE_URL="postgresql://qwikapply:$LOCAL_DB_PASSWORD@localhost:55432/qwikapply" REDIS_HOST=localhost REDIS_PORT=56379 REDIS_PASSWORD= \
  MINIO_ENDPOINT=localhost MINIO_PORT=59000 MINIO_ACCESS_KEY=qwikapply MINIO_SECRET_KEY="$LOCAL_FILES_PASSWORD" \
  API_HOST=127.0.0.1 API_PORT WEB_PORT API_URL="http://127.0.0.1:$API_PORT" WEB_URL="http://localhost:$WEB_PORT"

# Keys exported in your shell for other tools are not for this app: with one of them, resumes would go to that company.
# To use a key here, put it in .env.
unset OPENAI_API_KEY ANTHROPIC_API_KEY ANTHROPIC_AUTH_TOKEN GEMINI_API_KEY GOOGLE_API_KEY GOOGLE_APPLICATION_CREDENTIALS \
  AWS_ACCESS_KEY_ID AWS_SECRET_ACCESS_KEY AWS_SESSION_TOKEN AWS_PROFILE AWS_BEARER_TOKEN_BEDROCK 2>/dev/null || true

# This computer belongs to one person, so their first admin account may use the model on it, their Claude plan and free AI
# services. Never set this on a server: other people's work must not reach any of them.
export QWIKAPPLY_LOCAL_AI=true

# The login vault takes real sites only when the owner of this computer put this in .env (see apps/extension/README.md).
export QWIKAPPLY_REAL_LOGINS="$(sed -n 's/^QWIKAPPLY_REAL_LOGINS=//p' .env | tail -1)"

# Two job feeds allow personal use only (see .env.example). Turn them off here with QWIKAPPLY_PERSONAL_FEEDS=false in .env.
QWIKAPPLY_PERSONAL_FEEDS="$(sed -n 's/^QWIKAPPLY_PERSONAL_FEEDS=//p' .env | tail -1)"
export QWIKAPPLY_PERSONAL_FEEDS="${QWIKAPPLY_PERSONAL_FEEDS:-true}"

echo "1/4 Starting the database"; "${COMPOSE[@]}" up -d --wait
# Only reinstall packages when node_modules is missing or a package manifest/lockfile changed (override with FORCE_INSTALL=1).
DEPS_HASH=$(node -e '
const fs = require("fs"), c = require("crypto");
const h = c.createHash("sha256");
for (const f of ["package.json", "package-lock.json", "apps/api/package.json", "apps/web/package.json", "packages/shared/package.json"]) {
  if (fs.existsSync(f)) h.update(f + "\0").update(fs.readFileSync(f));
}
console.log(h.digest("hex"));
')
if [ "${FORCE_INSTALL:-}" = 1 ] || [ ! -d node_modules ] || [ "$(cat "$RUN/deps.sha256" 2>/dev/null || true)" != "$DEPS_HASH" ]; then
  echo "2/4 Installing"; npm ci --no-audit --no-fund > "$RUN/install.log" 2>&1 || fail "Install failed, see $RUN/install.log"
  printf '%s\n' "$DEPS_HASH" > "$RUN/deps.sha256"
else
  echo "2/4 Installing (skipped — packages unchanged)"
fi
if ! (cd apps/api && node -e 'const fs = require("fs"), p = require("playwright"); process.exit(fs.existsSync(p.chromium.executablePath()) ? 0 : 1)') 2>/dev/null; then
  (cd apps/api && npx playwright install chromium) >> "$RUN/install.log" 2>&1 || echo "  The apply browser didn't install; everything else works. See $RUN/install.log"
fi
echo "3/4 Building"
{ npm run db:generate && npm run db:migrate:deploy --workspace=apps/api; } > "$RUN/build.log" 2>&1 || fail "Database setup failed, see $RUN/build.log"
npm run build --workspace=apps/api > "$RUN/build-api.log" 2>&1 & PID_API=$!
npm run build --workspace=apps/web > "$RUN/build-web.log" 2>&1 & PID_WEB=$!
npm run build:extension > "$RUN/build-ext.log" 2>&1 & PID_EXT=$!
BUILD_OK=1
wait "$PID_API" || { echo "  API build failed, see $RUN/build-api.log" >&2; BUILD_OK=0; }
wait "$PID_WEB" || { echo "  Web build failed, see $RUN/build-web.log" >&2; BUILD_OK=0; }
wait "$PID_EXT" || { echo "  Extension build failed, see $RUN/build-ext.log" >&2; BUILD_OK=0; }
cat "$RUN/build-api.log" "$RUN/build-web.log" "$RUN/build-ext.log" >> "$RUN/build.log"
[ "$BUILD_OK" = 1 ] || fail "Build failed, see $RUN/build.log"
echo "4/4 Starting"
(cd apps/api && exec nohup node dist/main) > "$RUN/api.log" 2>&1 & echo $! > "$RUN/api.pid"
(cd apps/web && exec nohup node ../../node_modules/next/dist/bin/next start -p "$WEB_PORT" -H 127.0.0.1) > "$RUN/web.log" 2>&1 & echo $! > "$RUN/web.pid"
for _ in $(seq 60); do
  if curl -fs "$API_URL/api/v1/health" >/dev/null 2>&1 && curl -fs "$WEB_URL/login" >/dev/null 2>&1; then
    echo "✓ Running. Open $WEB_URL"; echo "$WEB_URL" > "$RUN/url"; exit 0
  fi
  sleep 1
done
fail "It didn't start in a minute. See $RUN/api.log and $RUN/web.log"
