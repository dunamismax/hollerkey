#!/usr/bin/env bash
# Create HollerKey's PostgreSQL databases, roles and credentials, and its
# session secret, on ubuntu-vm (P0.4). Run as root, inside with-deploy-lock;
# safe to rerun (existing passwords and the secret are kept):
#   with-deploy-lock bash /home/sawyer/github/hollerkey/deploy/setup-database.sh
#
# Follows the host's role model for app databases (docs/web-platform.md in
# ubuntu-vm-backup, section 7):
#   hollerkey              the site database, owned by a NOLOGIN role
#   hollerkey_owner        owns the database and its `app` and `drizzle` schemas
#   hollerkey_migration    LOGIN, NOINHERIT; may SET ROLE to the owner, which
#                          the release's migrator does (DB_OWNER_ROLE)
#   hollerkey_web          LOGIN, NOINHERIT; reads and writes rows only
#   hollerkey_test         LOGIN, CREATEDB; owns the separate hollerkey_test
#                          database used by the deploy's test run, and the
#                          per-run clones of it Vitest makes and drops
#                          (hollerkey_test_r<pid>_*), so database tests run in
#                          parallel
# Each role may connect only to its database over 127.0.0.1 with
# scram-sha-256 (pg_hba.conf); the test role to its clones too, by a regular
# expression. All roles use search_path = app. The web role cannot see the
# `drizzle` schema, where Drizzle's migrator records applied migrations.
# Credentials are written once as root-only env files in /etc/web-apps/hollerkey:
#   web.env        DATABASE_URL for the service (EnvironmentFile in the unit)
#   migration.env  DATABASE_URL and DB_OWNER_ROLE for update.sh's migration step
#   test.env       HOLLERKEY_TEST_DATABASE_URL for update.sh's test run
# The session secret, which signs every guest's cookie, is made once in
# /var/lib/hollerkey/secret (root-only). The web unit receives a read-only copy
# through LoadCredential=; update.sh derives the voice service's key from it.
# Passwords and the secret are never printed or passed on a command line.
set -euo pipefail

[[ $EUID -eq 0 ]] || { echo "run as root" >&2; exit 1; }

DB=hollerkey
TEST_DB=hollerkey_test
OWNER=${DB}_owner
WEB=${DB}_web
MIGRATION=${DB}_migration
TESTER=$TEST_DB
ETC=/etc/web-apps/hollerkey
STATE=/var/lib/hollerkey
HOST=127.0.0.1
PORT=5432

CLUSTER=$(pg_lsclusters --no-header | awk '$2 == "main" { print $1; exit }')
[[ -n $CLUSTER ]] || { echo "no PostgreSQL main cluster" >&2; exit 1; }
HBA=/etc/postgresql/$CLUSTER/main/pg_hba.conf

install -d -m 0700 -o root -g root "$ETC"

# The password in an env file's URL, or a new random one (hex needs no URL
# escaping).
password_from() {
    local file=$1 key=$2
    if [[ -f $file ]]; then
        sed -n "s|^$key=postgresql://[^:]*:\\([^@]*\\)@.*|\\1|p" "$file"
    else
        openssl rand -hex 24
    fi
}
WEB_PW=$(password_from "$ETC/web.env" DATABASE_URL)
MIGRATION_PW=$(password_from "$ETC/migration.env" DATABASE_URL)
TEST_PW=$(password_from "$ETC/test.env" HOLLERKEY_TEST_DATABASE_URL)
for pw in "$WEB_PW" "$MIGRATION_PW" "$TEST_PW"; do
    [[ $pw =~ ^[0-9a-f]{48}$ ]] || { echo "unexpected password format in $ETC" >&2; exit 1; }
done

export WEB_PW MIGRATION_PW TEST_PW
psql_admin() {
    sudo --preserve-env=WEB_PW,MIGRATION_PW,TEST_PW -u postgres \
        psql -X -q -v ON_ERROR_STOP=1 \
        -v db="$DB" -v test_db="$TEST_DB" -v owner="$OWNER" -v web="$WEB" \
        -v migration="$MIGRATION" -v tester="$TESTER" "$@"
}

psql_admin -d postgres <<'SQL'
\getenv web_pw WEB_PW
\getenv migration_pw MIGRATION_PW
\getenv test_pw TEST_PW
SELECT format('CREATE ROLE %I', r) FROM unnest(ARRAY[:'owner', :'web', :'migration', :'tester']) AS r
    WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = r) \gexec
ALTER ROLE :"owner" NOLOGIN;
ALTER ROLE :"web" LOGIN NOINHERIT CONNECTION LIMIT 12 PASSWORD :'web_pw';
ALTER ROLE :"migration" LOGIN NOINHERIT CONNECTION LIMIT 12 PASSWORD :'migration_pw';
ALTER ROLE :"tester" LOGIN NOINHERIT CREATEDB PASSWORD :'test_pw';
GRANT :"owner" TO :"migration" WITH INHERIT FALSE, SET TRUE;
SELECT format('CREATE DATABASE %I OWNER %I ENCODING %L TEMPLATE template0', :'db', :'owner', 'UTF8')
    WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'db') \gexec
SELECT format('CREATE DATABASE %I OWNER %I ENCODING %L TEMPLATE template0', :'test_db', :'tester', 'UTF8')
    WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = :'test_db') \gexec
REVOKE ALL ON DATABASE :"db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"db" TO :"web", :"migration";
REVOKE ALL ON DATABASE :"test_db" FROM PUBLIC;
GRANT CONNECT ON DATABASE :"test_db" TO :"tester";
ALTER ROLE :"web" IN DATABASE :"db" SET search_path = app, pg_catalog;
ALTER ROLE :"migration" IN DATABASE :"db" SET search_path = app, pg_catalog;
ALTER ROLE :"owner" IN DATABASE :"db" SET search_path = app, pg_catalog;
ALTER ROLE :"web" SET idle_in_transaction_session_timeout = '30s';
ALTER ROLE :"web" SET statement_timeout = '30s';
ALTER ROLE :"migration" SET idle_in_transaction_session_timeout = '30s';
SQL

psql_admin -d "$DB" <<'SQL'
CREATE SCHEMA IF NOT EXISTS app AUTHORIZATION :"owner";
CREATE SCHEMA IF NOT EXISTS drizzle AUTHORIZATION :"owner";
REVOKE ALL ON SCHEMA drizzle FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA app TO :"web";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA app
    GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO :"web";
ALTER DEFAULT PRIVILEGES FOR ROLE :"owner" IN SCHEMA app
    GRANT USAGE, SELECT ON SEQUENCES TO :"web";
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA app TO :"web";
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA app TO :"web";
SQL

# Allow each role into its own database before the host's final reject rules.
# The previous file is kept as /root/pg_hba.conf.before-hollerkey-<time>, and
# put back if the new one does not parse.
add_hba() {
    local line="host    $1    $2    $HOST/32    scram-sha-256"
    # Fields compared as text: a database may be a regular expression.
    awk -v db="$1" -v user="$2" '$1 == "host" && $2 == db && $3 == user { found = 1 } END { exit !found }' \
        "$HBA" && return
    if (( ! HBA_CHANGED )); then
        HBA_BACKUP=/root/pg_hba.conf.before-hollerkey-$(date -u +%Y%m%dT%H%M%SZ)
        cp -p "$HBA" "$HBA_BACKUP"
    fi
    local reject
    reject=$(grep -nE '^host[[:space:]]+all[[:space:]]+all[[:space:]]+0\.0\.0\.0/0[[:space:]]+reject' "$HBA" | head -1 | cut -d: -f1)
    if [[ -n $reject ]]; then
        sed -i "${reject}i $line" "$HBA"
    else
        echo "$line" >> "$HBA"
    fi
    HBA_CHANGED=1
}
HBA_CHANGED=0
HBA_BACKUP=
add_hba "$DB" "$WEB"
add_hba "$DB" "$MIGRATION"
add_hba "$TEST_DB" "$TESTER"
add_hba "/^${TEST_DB}_r[0-9]+_" "$TESTER"
if (( HBA_CHANGED )); then
    errors=$(runuser -u postgres -- psql -X -Atc "SELECT count(*) FROM pg_hba_file_rules WHERE error IS NOT NULL")
    if [[ $errors != 0 ]]; then
        cp -p "$HBA_BACKUP" "$HBA"
        echo "pg_hba.conf had errors; restored the previous file" >&2
        exit 1
    fi
    systemctl reload "postgresql@$CLUSTER-main"
    echo "pg_hba.conf: added HollerKey's rules (previous file in $HBA_BACKUP)"
fi

write_env() {
    local file=$1 content=$2
    umask 077
    printf '%s\n' "$content" > "$file.tmp"
    chown root:root "$file.tmp"
    chmod 0600 "$file.tmp"
    mv -f "$file.tmp" "$file"
}
write_env "$ETC/web.env" "DATABASE_URL=postgresql://$WEB:$WEB_PW@$HOST:$PORT/$DB"
write_env "$ETC/migration.env" "DATABASE_URL=postgresql://$MIGRATION:$MIGRATION_PW@$HOST:$PORT/$DB
DB_OWNER_ROLE=$OWNER"
write_env "$ETC/test.env" "HOLLERKEY_TEST_DATABASE_URL=postgresql://$TESTER:$TEST_PW@$HOST:$PORT/$TEST_DB"

# The session secret: made once, never replaced (a new one signs every guest out).
install -d -m 0700 -o root -g root "$STATE"
if [[ ! -s $STATE/secret ]]; then
    (umask 077 && openssl rand -hex 32 > "$STATE/secret.tmp")
    chmod 0600 "$STATE/secret.tmp"
    mv -f "$STATE/secret.tmp" "$STATE/secret"
    echo "made the session secret in $STATE/secret"
fi

echo "PostgreSQL $CLUSTER: $DB and $TEST_DB are ready; credentials are in $ETC"
