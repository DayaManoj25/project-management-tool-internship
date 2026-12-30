#!/usr/bin/env bash
# Starts every part of TeamFlow in one container, in the order that shows the
# site soonest. If any part stops, the container stops and the host restarts it.
set -euo pipefail
: "${DATABASE_URL:?set DATABASE_URL}" "${JWT_ACCESS_SECRET:?set JWT_ACCESS_SECRET}"
export TRUST_PROXY_HOPS=1 # Nginx passes on exactly one address: the visitor's (nginx-main.conf)
export REDIS_URL=redis://127.0.0.1:6379 UPLOAD_DIR=/app/uploads COOKIE_SECURE=true
export SHARED_DEMO_LOGINS="${SHARED_DEMO_LOGINS:-true}" UPLOAD_TOTAL_LIMIT_MB="${UPLOAD_TOTAL_LIMIT_MB:-100}"
# Two Node programs share 512 MB: keep each one's memory small
export NODE_OPTIONS="${NODE_OPTIONS:---max-old-space-size=160}"
WEB_PORT="${PORT:-10000}"

stop() { trap - TERM INT; kill $(jobs -p) 2>/dev/null || true; wait || true; exit 0; }
trap stop TERM INT

# The same site rules as everywhere else; only the port and the API's address differ
sed -e "s/listen 80;/listen $WEB_PORT;/" -e 's#http://backend:4000#http://127.0.0.1:4000#' \
    -e 's#$proxy_add_x_forwarded_for#$visitor_ip#' -e 's#/etc/nginx/snippets/#/etc/teamflow/#' /etc/teamflow/nginx.conf > /tmp/site.conf

rm -f /tmp/reset-demo
node prepare-db.cjs
if [ -f /tmp/reset-demo ]; then node dist/prisma/seed.js --reset; fi

# Jobs only need to survive while the container runs: nothing is written to disk
redis-server --bind 127.0.0.1 --save "" --appendonly no --maxmemory 40mb --maxmemory-policy noeviction --loglevel warning &
PORT=4000 node dist/src/server.js &
until (: < /dev/tcp/127.0.0.1/4000) 2>/dev/null; do sleep 0.3; done
nginx -e stderr -c /etc/teamflow/nginx-main.conf -g 'daemon off;' &
node dist/src/worker.js & # last: visitors don't have to wait for it

wait -n || true
echo "A part of TeamFlow stopped; stopping the container" >&2
kill $(jobs -p) 2>/dev/null || true
exit 1
