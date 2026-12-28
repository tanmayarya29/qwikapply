#!/usr/bin/env bash
# Runs QwikApply from the published images: ./start.sh   (./start.sh stop to stop it)
# Safe to run again: it keeps the passwords, the database and the files from the last time.
set -euo pipefail
cd "$(dirname "$0")"

fail() { echo "$1" >&2; exit 1; }
command -v docker >/dev/null && docker compose version >/dev/null 2>&1 || fail "Docker with Compose is needed: https://docs.docker.com/get-docker/"
docker info >/dev/null 2>&1 || fail "Docker isn't running. Start it, then run this again"

if [ "${1:-}" = stop ]; then
  [ -f .env ] || fail "Nothing has been started from this folder"
  QWIKAPPLY_VERSION=$(cat VERSION) docker compose stop
  echo "Stopped. Your data is kept."; exit 0
fi

umask 077
secret() { od -An -N32 -tx1 /dev/urandom | tr -d ' \n'; }
if [ ! -f .env ]; then
  cat > .env <<ENV
# Made by start.sh. Keep this file: without ENCRYPTION_KEY the stored logins and tokens cannot be read.
DB_PASSWORD=$(secret)
FILES_PASSWORD=$(secret)
JWT_SECRET=$(secret)
ENCRYPTION_KEY=$(secret)
# Add at least one AI key, then run ./start.sh again.
GEMINI_API_KEY=
ANTHROPIC_API_KEY=
OPENAI_API_KEY=
ENV
  echo "Made .env with new passwords."
fi

export QWIKAPPLY_VERSION="${QWIKAPPLY_VERSION:-$(cat VERSION)}"
docker compose up -d --wait api web
docker compose up -d worker
echo "Running. Open http://localhost:3000 (use Chrome) and create your account."
grep -qE '^(GEMINI|ANTHROPIC|OPENAI)_API_KEY=.+' .env || echo "No AI key yet: put one in $(pwd)/.env and run ./start.sh again."
