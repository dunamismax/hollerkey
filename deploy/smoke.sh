#!/usr/bin/env bash
# The site's smoke check: its main route, a 404, /healthz, the headers it
# promises, the API's config and, once the voice service is deployed, the route
# to it. deploy/update.sh runs it against the release candidate, the live port
# and the public site; it is also the quick check of the live site.
#
#   deploy/smoke.sh [--candidate] [--voice] [--revision COMMIT] BASE_URL
#
#   BASE_URL      http://127.0.0.1:PORT for a local server, or https://hollerkey.com
#   --candidate   a release candidate (HOLLERKEY_CANDIDATE=1): /healthz must also
#                 report that this release can read the database's schema and
#                 restore every persistent channel (`rooms`, P2.1), and
#                 the API, which a candidate does not serve, is not checked
#   --voice       the release has a voice service (P1.4): /voice-files.json is
#                 served, and on the public site /voice reaches the voice service
#   --revision    /healthz must report this commit
#
# Exits non-zero at the first failure and says what failed. It never creates a
# guest or a room, so it leaves no row behind.
set -Eeuo pipefail

candidate=0
voice=0
revision=
while (($#)); do
    case $1 in
        --candidate) candidate=1; shift ;;
        --voice) voice=1; shift ;;
        --revision) revision=$2; shift 2 ;;
        -*) echo "smoke: unknown option $1" >&2; exit 64 ;;
        *) break ;;
    esac
done
(($# == 1)) || { echo 'usage: smoke.sh [--candidate] [--voice] [--revision COMMIT] BASE_URL' >&2; exit 64; }
base=${1%/}
public=0
[[ $base == https://* ]] && public=1

fail() { echo "smoke: $base: $*" >&2; exit 1; }
# Node for the JSON checks: the machine's own, or ubuntu-vm's /opt/node-26.
node=$(command -v node || echo /opt/node-26/bin/node)
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# Behind Caddy the server sees the public host and scheme; locally, say so.
local_headers=()
((public)) || local_headers=(-H 'Host: hollerkey.com' -H 'X-Forwarded-Proto: https')

# fetch PATH: the status code; the headers and body are left in $work.
fetch() {
    curl -sS --max-time 20 "${local_headers[@]}" -D "$work/headers" -o "$work/body" \
        -w '%{http_code}' "$base$1" || true
}
header() { grep -i "^$1:" "$work/headers" | head -n 1 | cut -d: -f2- | tr -d '\r' | sed 's/^ *//'; }

status=$(fetch /healthz)
[[ $status == 200 ]] || fail "/healthz answered $status: $(head -c 300 "$work/body")"
[[ $(header cache-control) == *no-store* ]] || fail "/healthz may be cached"
"$node" - "$work/body" "$revision" "$candidate" <<'JS' || fail "/healthz: $(head -c 300 "$work/body")"
const [file, revision, candidate] = process.argv.slice(2);
const body = JSON.parse(require('node:fs').readFileSync(file, 'utf8'));
const fail = (message) => { console.error(message); process.exit(1); };
if (body.status !== 'ok') fail('status is not ok');
if (revision && body.revision !== revision) fail(`revision is ${body.revision}, not ${revision}`);
if (body.database !== 'ok') fail('database is not ok');
if (candidate === '1') {
    if (body.schema !== 'ok') fail('this release cannot read the database schema');
    if (body.rooms !== 'ok') fail('this release cannot restore every persistent channel');
}
JS

status=$(fetch /)
[[ $status == 200 ]] || fail "/ answered $status"
[[ $(header content-type) == text/html* ]] || fail "/ is not HTML"
[[ $(header content-security-policy) == *"script-src 'self'"* ]] || fail "/ has no page policy"
[[ $(header content-security-policy) == *"frame-ancestors 'none'"* ]] || fail "/ may be framed"
[[ $(header x-content-type-options) == nosniff ]] || fail "/ lacks X-Content-Type-Options"
[[ $(header x-frame-options) == DENY ]] || fail "/ lacks X-Frame-Options"
[[ $(header referrer-policy) == strict-origin-when-cross-origin ]] || fail "/ lacks Referrer-Policy"
# The microphone for the site's own pages, and nothing else.
[[ $(header permissions-policy) == 'camera=(), microphone=(self), geolocation=()' ]] ||
    fail "/ sends Permissions-Policy: $(header permissions-policy)"
((public)) && { [[ $(header strict-transport-security) == max-age=* ]] || fail "/ lacks HSTS"; }
# The console renders in the browser (src/routes/+layout.ts), so the page is
# SvelteKit's shell: check that it starts the app. P3.5's server-rendered pages
# can be checked for their words.
grep -q '_app/immutable/entry/start\.' "$work/body" || fail "/ does not start the app"

status=$(fetch "/no-such-page-$RANDOM")
[[ $status == 404 ]] || fail "an unknown page answered $status, not 404"
status=$(fetch /_app/immutable/missing.js)
[[ $status == 404 ]] || fail "a missing asset answered $status, not 404"

if ((voice)); then
    # The hashes of the files the release's pages run (P1.4).
    status=$(fetch /voice-files.json)
    [[ $status == 200 ]] || fail "/voice-files.json answered $status"
    grep -q '"format": 1' "$work/body" || fail "/voice-files.json is not a list of format 1"
    # The room page runs voice (P3.2): the list names the SFrame worker.
    grep -q '"voice": {}' "$work/body" && fail "/voice-files.json lists no voice files"
    grep -q 'sframe.worker' "$work/body" || fail "/voice-files.json does not list the voice worker"
fi

if ((!candidate)); then
    status=$(fetch /api/config)
    [[ $status == 200 ]] || fail "/api/config answered $status"
    grep -q '"protocol":' "$work/body" || fail "/api/config names no protocol: $(head -c 100 "$work/body")"
    [[ $(header cache-control) == *no-store* ]] || fail "/api/config may be cached"
    ((public)) && { [[ $(header content-security-policy) == *"default-src 'self'"* ]] || fail "/api/config has no policy"; }
    # An unsafe request from another site's page is refused.
    status=$(curl -sS --max-time 20 "${local_headers[@]}" -o /dev/null -w '%{http_code}' \
        -X POST -H 'Origin: https://elsewhere.invalid' -H 'Content-Type: application/json' \
        --data '{}' "$base/api/session" || true)
    [[ $status == 403 ]] || fail "POST /api/session from another origin answered $status, not 403"
fi

if ((public)); then
    status=$(curl -sS --max-time 20 -o /dev/null -w '%{http_code} %{redirect_url}' "https://www.${base#https://}/no-such-page" || true)
    [[ $status == "301 $base/no-such-page" ]] || fail "www answered $status"
    if ((voice)); then
        # /voice reaches the voice service: it is what refuses a page from another
        # origin with 403. The Node server would drop the handshake instead.
        status=$(curl -sS --http1.1 --max-time 20 -o /dev/null -w '%{http_code}' \
            -H 'Connection: Upgrade' -H 'Upgrade: websocket' -H 'Sec-WebSocket-Version: 13' \
            -H 'Sec-WebSocket-Key: aG9sbGVya2V5LXNtb2tlIQ==' -H 'Origin: https://elsewhere.invalid' \
            "$base/voice" || true)
        [[ $status == 403 ]] || fail "/voice from another origin answered $status, not the voice service's 403"
    fi
fi
echo "smoke: $base ok"
