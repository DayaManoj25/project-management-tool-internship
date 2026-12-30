#!/usr/bin/env bash
# Smoke test: the security headers are on every kind of response Nginx serves.
#   bash scripts/smoke-security-headers.sh http://localhost
# Used by CI (docker job); also handy after a deployment.
set -euo pipefail
BASE="${1:-http://localhost}"
fail=0

# On GitHub the reason also becomes an annotation, readable without the log
problem() { echo "FAIL  $1"; [ -z "${GITHUB_ACTIONS:-}" ] || echo "::error title=Security headers::$1"; fail=1; }

# Headers are fetched into a variable first, then searched. With
# `curl | grep -q`, grep stops at the first match, the writer can fail with
# "broken pipe", and `pipefail` would report a header that IS there as missing.
headers_of() { curl -s -o /dev/null -D - "$1" | tr -d '\r'; }

check() { # check <headers> <label> <header> <expected substring>
  if grep -qi "^$3: .*$4" <<< "$1"; then
    echo "ok    $2  $3"
  else
    problem "$2  $3 should contain: $4 (got: $(grep -i "^$3:" <<< "$1" || head -n 1 <<< "$1"))"
  fi
}

PAGE=$(curl -s "$BASE/")
ASSET=$(grep -oE -m 1 '/assets/[^"]+\.js' <<< "$PAGE" || true)
[ -n "$ASSET" ] || problem "$BASE/ is not the built app: no /assets/*.js in the page (starts with: ${PAGE:0:80})"
# the app page, a deep link (SPA fallback), a hashed asset, the theme script
for url in "$BASE/" "$BASE/projects/1" "$BASE$ASSET" "$BASE/theme-init.js"; do
  headers=$(headers_of "$url")
  check "$headers" "$url" "Content-Security-Policy" "script-src 'self';"
  check "$headers" "$url" "Content-Security-Policy" "frame-ancestors 'none'"
  check "$headers" "$url" "X-Content-Type-Options" "nosniff"
  check "$headers" "$url" "X-Frame-Options" "DENY"
  check "$headers" "$url" "Referrer-Policy" "strict-origin-when-cross-origin"
done

# Caching headers must survive next to them (the add_header trap)
home=$(headers_of "$BASE/")
check "$home" "$BASE/" "Cache-Control" "no-cache"
check "$(headers_of "$BASE$ASSET")" "$BASE$ASSET" "Cache-Control" "immutable"

# The Nginx version is not advertised
if grep -qiE '^server: nginx/[0-9]' <<< "$home"; then problem "Server header shows the Nginx version"; else echo "ok    Server header hides the version"; fi

# API responses carry helmet's policy, exactly ONCE (Nginx doesn't add a second one)
api=$(headers_of "$BASE/api/v1/health")
csp_count=$(grep -ci '^content-security-policy:' <<< "$api" || true)
if [ "$csp_count" = "1" ]; then echo "ok    API has one Content-Security-Policy"; else problem "API has $csp_count Content-Security-Policy headers, expected 1"; fi

if [ "$fail" != 0 ]; then exit 1; fi
echo "security headers ok"
