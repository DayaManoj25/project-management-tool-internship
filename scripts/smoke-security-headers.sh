#!/usr/bin/env bash
# Smoke test: the security headers are on every kind of response Nginx serves.
#   bash scripts/smoke-security-headers.sh http://localhost
# Used by CI (docker job); also handy after a deployment.
set -euo pipefail
BASE="${1:-http://localhost}"
fail=0

headers_of() { curl -s -o /dev/null -D - "$1" | tr -d '\r'; }

check() { # check <url> <header> <expected substring>
  if headers_of "$1" | grep -qi "^$2: .*$3"; then
    echo "ok    $1  $2"
  else
    echo "FAIL  $1  $2 should contain: $3"
    fail=1
  fi
}

ASSET=$(curl -s "$BASE/" | grep -oE '/assets/[^"]+\.js' | head -n 1)
# the app page, a deep link (SPA fallback), a hashed asset, the theme script
for url in "$BASE/" "$BASE/projects/1" "$BASE$ASSET" "$BASE/theme-init.js"; do
  check "$url" "Content-Security-Policy" "script-src 'self';"
  check "$url" "Content-Security-Policy" "frame-ancestors 'none'"
  check "$url" "X-Content-Type-Options" "nosniff"
  check "$url" "X-Frame-Options" "DENY"
  check "$url" "Referrer-Policy" "strict-origin-when-cross-origin"
done

# Caching headers must survive next to them (the add_header trap)
check "$BASE/" "Cache-Control" "no-cache"
check "$BASE$ASSET" "Cache-Control" "immutable"

# The Nginx version is not advertised
if headers_of "$BASE/" | grep -qiE '^server: nginx/[0-9]'; then echo "FAIL  Server header shows the Nginx version"; fail=1; else echo "ok    Server header hides the version"; fi

# API responses carry helmet's policy, exactly ONCE (Nginx doesn't add a second one)
csp_count=$(headers_of "$BASE/api/v1/health" | grep -ci '^content-security-policy:' || true)
if [ "$csp_count" = "1" ]; then echo "ok    API has one Content-Security-Policy"; else echo "FAIL  API has $csp_count Content-Security-Policy headers"; fail=1; fi

[ "$fail" = 0 ] && echo "security headers ok" || exit 1
