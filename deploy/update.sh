#!/usr/bin/env bash
# Put the newest version from GitHub online. Data is kept.
#   bash deploy/update.sh
set -euo pipefail
cd "$(dirname "$0")/.."
git pull --ff-only
docker compose up -d --build --remove-orphans
# Nginx looks up the backend's address only when it starts, and a rebuilt
# backend may have a new one ("502 Bad Gateway" otherwise). Caddy reads its
# Caddyfile only when it starts.
docker compose restart nginx caddy
docker image prune -f >/dev/null # old, unused image versions
docker compose ps
