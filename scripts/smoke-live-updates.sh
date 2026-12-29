#!/usr/bin/env bash
# Smoke test for live updates (Socket.IO) through the proxy, using only curl.
#   bash scripts/smoke-live-updates.sh http://localhost
# Used by CI (docker job); also handy after a deployment.
set -euo pipefail
BASE="${1:-http://localhost}"

# 1. The proxy passes the WebSocket upgrade: the server answers
#    "101 Switching Protocols" (the connection becomes a WebSocket).
#    curl keeps an open WebSocket waiting, so --max-time ends it.
status=$(curl -s -i -N --max-time 3 \
  -H 'Connection: Upgrade' -H 'Upgrade: websocket' \
  -H 'Sec-WebSocket-Version: 13' -H 'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==' \
  "$BASE/socket.io/?EIO=4&transport=websocket" | head -n 1 || true)
echo "websocket upgrade: $status"
echo "$status" | grep -q ' 101' || { echo "FAIL: the proxy did not pass the WebSocket upgrade"; exit 1; }

# 2. Socket.IO connects a logged-in user and refuses a fake token.
#    Spoken over "long polling" (plain HTTP requests), which curl can do:
#      GET  -> 0{"sid":...}           open a session
#      POST -> 40{"token":"..."}      "connect me, here is my token"
#      GET  -> 40{"sid":...}          accepted   /   44{"message":...} refused
socketio_connect() {
  local token="$1" sid
  sid=$(curl -fsS "$BASE/socket.io/?EIO=4&transport=polling" | sed -E 's/^0\{"sid":"([^"]+)".*/\1/')
  curl -fsS -X POST -H 'Content-Type: text/plain;charset=UTF-8' \
    --data "40{\"token\":\"$token\"}" "$BASE/socket.io/?EIO=4&transport=polling&sid=$sid" > /dev/null
  curl -fsS "$BASE/socket.io/?EIO=4&transport=polling&sid=$sid"
}

TOKEN=$(curl -fsS -X POST "$BASE/api/v1/auth/login" \
  -H 'Content-Type: application/json' \
  -d '{"email":"maya@teamflow.example","password":"Password123!"}' \
  | python3 -c 'import sys, json; print(json.load(sys.stdin)["accessToken"])')

accepted=$(socketio_connect "$TOKEN")
echo "real token: $accepted"
echo "$accepted" | grep -q '^40{"sid"' || { echo "FAIL: a valid token was not accepted"; exit 1; }

refused=$(socketio_connect "not-a-real-token")
echo "fake token: $refused"
echo "$refused" | grep -q '^44{' || { echo "FAIL: a fake token was not refused"; exit 1; }

echo "live updates ok"
