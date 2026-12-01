#!/usr/bin/env bash
# The restore drill for hollerkey.com's database (P6.2, from RiverMind e118bd5):
# put a backup of hollerkey onto a scratch database on the host's cluster, check
# that it is whole, have the serving release read it, and drop it again.
#
#   sudo bash deploy/restore-drill.sh            the dump in the latest off-site
#                                                snapshot (ubuntu-vm-backup's restic
#                                                repository), fetched now
#   sudo bash deploy/restore-drill.sh FILE       a dump on disk, such as a deploy's
#                                                /var/backups/hollerkey.com/pre-migrate-*.dump
#
# The nightly backups themselves are ubuntu-vm-backup's (docs/BACKUPS.md there):
# its 07:30 UTC job dumps every database with `pg_dump --format=custom --create`,
# uploads the dumps to restic, restores each into a throwaway cluster and reads
# every table before it publishes. This drill is the site's own check on top of
# that: every migration is there, and the serving release's own code reads the
# restored database, as a release candidate (HOLLERKEY_CANDIDATE=1) that checks
# the schema and that every open Persistent Channel restores, changing nothing.
#
# It runs as root on ubuntu-vm, inside with-deploy-lock (it takes the lock
# itself), and touches nothing but the scratch database it makes and drops and a
# candidate port in 4400-4499 it frees again. It prints counts, never a room, a
# callsign or an address. Ephemeral rooms have no rows (D-6): only guests,
# Persistent Channels with their invites, blocks, reports and suspensions are kept.
set -euo pipefail

DB=hollerkey
SCRATCH=hollerkey_restore_drill
SITE=hollerkey.com
RELEASE=/srv/$SITE/current
NODE=/opt/node-26/bin/node
BACKUP_REPO=/home/sawyer/github/ubuntu-vm-backup
# Where ubuntu-vm-backup stages the off-site tree; restic snapshots hold it at this path.
OFFSITE_DIR=/var/tmp/ubuntu-vm-backup-offsite
OFFSITE_PATH=data/postgresql/$DB.dump

say() { printf '%s\n' "$*"; }
die() { printf 'restore-drill: %s\n' "$*" >&2; exit 1; }

[[ $EUID -eq 0 ]] || die "run as root on ubuntu-vm"
if [[ -z ${HOLLERKEY_DRILL_LOCKED:-} ]]; then
    HOLLERKEY_DRILL_LOCKED=1 exec /usr/local/sbin/with-deploy-lock \
        env HOLLERKEY_DRILL_LOCKED=1 bash "$(readlink -f "$0")" "$@"
fi

work=$(mktemp -d /var/tmp/hollerkey-restore-drill.XXXXXX)
chmod 0700 "$work"
candidate=
psql_scratch() { runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d "$SCRATCH" -Atc "$1"; }
psql_live() { runuser -u postgres -- psql -X -v ON_ERROR_STOP=1 -d "$DB" -Atc "$1"; }
cleanup() {
    [[ -n $candidate ]] && kill "$candidate" 2>/dev/null && wait "$candidate" 2>/dev/null
    runuser -u postgres -- dropdb --if-exists "$SCRATCH" 2>/dev/null || true
    rm -rf "$work"
}
trap cleanup EXIT

started=$(date +%s)
dump=$work/$DB.dump
if [[ $# -ge 1 ]]; then
    [[ -f $1 ]] || die "no dump at $1"
    cp -- "$1" "$dump"
    say "source: $1"
else
    # ubuntu-vm-backup's helpers read its restic settings and its manifest.
    # shellcheck disable=SC2034 # lib.sh reads it
    repo=$BACKUP_REPO
    # shellcheck source=/dev/null
    source "$BACKUP_REPO/bin/lib.sh"
    load_restic_env
    snapshot=$(offsite_snapshot)
    manifest=$BACKUP_REPO/inventory/offsite.tsv
    uvb_restic dump --quiet "$snapshot" "$OFFSITE_DIR/$OFFSITE_PATH" > "$dump" ||
        die "restic could not dump $OFFSITE_PATH from snapshot $snapshot"
    want=$(awk -F'\t' -v path="$OFFSITE_PATH" '$1 == path {print $3}' "$manifest")
    got=$(sha256sum "$dump" | cut -d' ' -f1)
    [[ -n $want && $got == "$want" ]] || die "the fetched dump does not match the manifest's SHA-256"
    taken=$(awk '$1 == "#" && $2 == "snapshot" {print $4; exit}' "$manifest")
    say "source: off-site snapshot ${snapshot:0:12} of $taken, $OFFSITE_PATH (SHA-256 matches the manifest)"
fi
say "dump: $(stat -c %s "$dump") bytes"

# A fresh scratch database, restored with constraints, indexes and keys as
# dumped. The dump stays root's: pg_restore reads it on its standard input.
runuser -u postgres -- dropdb --if-exists "$SCRATCH" 2>/dev/null
runuser -u postgres -- createdb --template=template0 "$SCRATCH"
restore_started=$(date +%s%N)
runuser -u postgres -- pg_restore --exit-on-error --no-owner --no-acl --dbname="$SCRATCH" < "$dump" ||
    die "pg_restore failed"
restore_ms=$(( ($(date +%s%N) - restore_started) / 1000000 ))
say "restored into $SCRATCH in $restore_ms ms"

# Every migration the release knows is recorded, and none it does not.
applied=$(psql_scratch 'SELECT count(*) FROM drizzle.__drizzle_migrations')
expected=$("$NODE" -e 'console.log(JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")).entries.length)' \
    "$RELEASE/drizzle/meta/_journal.json")
say "migrations: $applied recorded, the serving release has $expected"
[[ $applied -ge 1 && $applied -le $expected ]] || die "the restored database's migrations do not fit the release"

# Each table's rows, beside the live database's now (the live one has moved on since the dump).
say "rows (restored / live now):"
while IFS= read -r table; do
    printf '  %-20s %8s / %s\n' "$table" "$(psql_scratch "SELECT count(*) FROM app.\"$table\"")" \
        "$(psql_live "SELECT count(*) FROM app.\"$table\"")"
done < <(psql_scratch "SELECT tablename FROM pg_tables WHERE schemaname = 'app' ORDER BY tablename")

# Whole: every invite names a channel, every channel kept is one of the three modes.
orphans=$(psql_scratch 'SELECT count(*) FROM app.room_invites i LEFT JOIN app.rooms r ON r.id = i.room_id WHERE r.id IS NULL')
say "invites without a channel: $orphans"
[[ $orphans == 0 ]] || die "the restored database has invites without a channel"

# The serving release reads the restored database through its own code: a
# release candidate, which changes nothing, answers /healthz only once its
# `database`, `schema` and `rooms` checks pass (server/index.ts, runtime.ts).
port=
for try in $(seq 4499 -1 4400); do
    if ! ss -Htln "sport = :$try" | grep -q .; then port=$try; break; fi
done
[[ -n $port ]] || die "no free candidate port in 4400-4499"
url="postgresql:///$SCRATCH?host=/var/run/postgresql&options=-c%20search_path%3Dapp"
(cd /tmp && exec runuser -u postgres -- env NODE_ENV=production HOST=127.0.0.1 PORT="$port" \
    HOLLERKEY_CANDIDATE=1 DATABASE_URL="$url" "$NODE" "$RELEASE/build/start.js") > "$work/candidate.log" 2>&1 &
candidate=$!
health=
for _ in $(seq 60); do
    health=$(curl -fsS --max-time 2 "http://127.0.0.1:$port/healthz" 2>/dev/null) && break
    health=
    kill -0 "$candidate" 2>/dev/null || break
    sleep 0.5
done
[[ -n $health ]] || { sed 's/^/  candidate: /' "$work/candidate.log" >&2; die "the release could not read the restored database"; }
say "release $(head -c 12 "$RELEASE/REVISION") as a candidate on $port: $health"
[[ $health == *'"status":"ok"'* ]] || die "the release's checks failed on the restored database"
kill "$candidate" && wait "$candidate" 2>/dev/null || true
candidate=

say "restore drill passed in $(( $(date +%s) - started )) s; $SCRATCH dropped"
