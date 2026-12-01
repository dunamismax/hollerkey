#!/usr/bin/env bash
# The control-plane load check (P6.4, after RiverMind Poker's 6e88146), run by hand on
# ubuntu-vm as root:
#
#   with-deploy-lock bash deploy/load-test.sh [RELEASE] [-- load-test.ts options]
#
# Starts a staging copy of a release (the current one by default) beside the live site and
# loads it with web/scripts/load-test.ts, then removes it. The copy is the live web unit with
# another port (4490), no voice service, its own session secret and its own database, made
# fresh for the run and dropped after: hollerkey_test_r1_load, which the test role's pg_hba
# line already admits (its clones' pattern), and which Vitest's clean-up of dead runs leaves
# alone, since "run 1" is systemd's pid and always alive. It has the live unit's sandbox and
# memory limits, so it costs what the site costs. The live site, its database, the voice
# service and Caddy are untouched. Run it inside with-deploy-lock so no deploy shares the
# machine with it. The script beside this one's checkout needs only Node 26.
set -Eeuo pipefail

SITE=hollerkey.com
UNIT=hollerkey-staging
PORT=4490
DB=hollerkey_test_r1_load
NODE=/opt/node-26/bin/node
HERE=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
SCRIPT=$HERE/../web/scripts/load-test.ts
CONF=/run/$UNIT-conf
UNIT_FILE=/run/systemd/system/$UNIT.service

die() {
	echo "load-test: $*" >&2
	exit 1
}
[[ $EUID -eq 0 ]] || die "run as root"
release=/srv/$SITE/current
if [[ $# -gt 0 && $1 != -- ]]; then
	release=$1
	shift
fi
if [[ ${1:-} == -- ]]; then shift; fi
release=$(readlink -f "$release")
[[ -f $release/build/start.js ]] || die "no release at $release"
[[ -f $SCRIPT ]] || die "no load script at $SCRIPT"
! ss -ltn "sport = :$PORT" | grep -q LISTEN || die "port $PORT is taken"

# shellcheck disable=SC1090
source <(grep '^HOLLERKEY_TEST_DATABASE_URL=' /etc/web-apps/hollerkey/test.env)
[[ -n ${HOLLERKEY_TEST_DATABASE_URL:-} ]] || die "no test database in test.env"
url=${HOLLERKEY_TEST_DATABASE_URL%/*}/$DB
owner=$(sed -E 's#^[a-z]+://([^:]+):.*#\1#' <<<"$HOLLERKEY_TEST_DATABASE_URL")

cleanup() {
	systemctl stop "$UNIT.service" 2>/dev/null || true
	rm -f "$UNIT_FILE"
	systemctl daemon-reload
	rm -rf "$CONF"
	sudo -u postgres dropdb --if-exists --force "$DB" || true
}
trap cleanup EXIT

echo "== a fresh database, $DB"
sudo -u postgres dropdb --if-exists --force "$DB"
sudo -u postgres createdb -O "$owner" "$DB"
DATABASE_URL=$url "$NODE" "$release/build/migrate.js"

echo "== the staging unit, $UNIT on 127.0.0.1:$PORT, from $release"
install -d -m 0700 "$CONF"
(umask 077 && openssl rand -hex 32 >"$CONF/secret" && printf 'DATABASE_URL=%s\n' "$url" >"$CONF/env")
sed -e "s|/srv/$SITE/current|$release|g" \
	-e "s|\bPORT=4324\b|PORT=$PORT|" \
	-e "s|ORIGIN=https://$SITE|ORIGIN=http://127.0.0.1:$PORT|" \
	-e '/^Environment=HOLLERKEY_VOICE_URL=/d' \
	-e '/^Environment=HOLLERKEY_ADMIN_SOCKET=/d' \
	-e "s|^EnvironmentFile=.*|EnvironmentFile=$CONF/env|" \
	-e "s|^LoadCredential=secret:.*|LoadCredential=secret:$CONF/secret|" \
	-e "s|^SyslogIdentifier=.*|SyslogIdentifier=$UNIT|" \
	-e 's|^Restart=on-failure|Restart=no|' \
	-e '/^\[Install\]/,$d' -e '/^#/d' \
	"$release/deploy/hollerkey-web.service" >"$UNIT_FILE"
if ! grep -q "PORT=$PORT" "$UNIT_FILE" || ! grep -q "EnvironmentFile=$CONF/env" "$UNIT_FILE" ||
	grep -q "PORT=4324\|/etc/web-apps\|/var/lib/hollerkey/secret\|HOLLERKEY_VOICE_URL\|HOLLERKEY_ADMIN_SOCKET" "$UNIT_FILE"; then
	die "could not make the staging unit"
fi
systemctl daemon-reload
systemctl start "$UNIT.service"
for _ in $(seq 1 90); do
	curl -fsS --max-time 2 "http://127.0.0.1:$PORT/healthz" 2>/dev/null | grep -q '"status":"ok"' && break
	systemctl is-active --quiet "$UNIT.service" || break
	sleep 1
done
curl -fsS --max-time 2 "http://127.0.0.1:$PORT/healthz" | grep -q '"status":"ok"' ||
	{
		journalctl -u "$UNIT.service" -n 40 --no-pager >&2
		die "the staging site did not start"
	}
echo "started; memory $(($(systemctl show -p MemoryCurrent --value "$UNIT") / 1048576)) MB"

echo "== the load"
"$NODE" "$SCRIPT" --url "http://127.0.0.1:$PORT" --unit "$UNIT" "$@"
echo "== the live site is still well: $(curl -fsS --max-time 5 http://127.0.0.1:4324/healthz)"
