#!/usr/bin/env bash
# Saves the database to deploy/backups and keeps the newest seven copies. Copy them to another machine as well.
set -euo pipefail
cd "$(dirname "$0")"
umask 077
mkdir -p backups
name="backups/qwikapply-$(date -u +%F).dump"
# Written under another name first, so a backup that fails halfway never replaces a good one.
docker compose exec -T postgres pg_dump -U qwikapply -Fc qwikapply > "$name.part"
docker compose exec -T postgres pg_restore --list < "$name.part" > /dev/null
mv "$name.part" "$name"
ls -1 backups/qwikapply-*.dump | sort -r | tail -n +8 | xargs -r rm --
echo "$(date -u +%FT%TZ) saved $name ($(stat -c %s "$name") bytes)"
