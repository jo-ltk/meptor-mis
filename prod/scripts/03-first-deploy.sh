#!/usr/bin/env bash
# First deployment on the server (after 01-host-setup.sh and 02-build-image.sh). Idempotent where possible.
# Usage (from the repository root):   MIS_DOMAIN=mis.example.com ACME_EMAIL=you@example.com bash prod/scripts/03-first-deploy.sh
# Set LOAD_DEMO=1 to also load the 287 synthetic demo records (for a pre-production client demo only).
# Secrets are generated into prod/secrets/ and prod/.env (chmod 600). They are never printed.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd); cd "$ROOT/prod"
umask 077; mkdir -p secrets
[ -f .env ] || cp .env.example .env
setenv() { grep -q "^$1=" .env && sed -i "s|^$1=.*|$1=$2|" .env || echo "$1=$2" >> .env; }
[ -n "${MIS_DOMAIN:-}" ] && setenv MIS_DOMAIN "$MIS_DOMAIN"; [ -n "${ACME_EMAIL:-}" ] && setenv ACME_EMAIL "$ACME_EMAIL"
set -a; . ./.env; set +a
case "$MIS_DOMAIN" in *example.com|"") echo "Set a real MIS_DOMAIN (DNS must point at this server)."; exit 1;; esac
gen() { openssl rand -hex 16; }
[ -s secrets/db_root_password ]      || gen > secrets/db_root_password
[ -s secrets/metabase_db_password ]  || gen > secrets/metabase_db_password
[ -s secrets/admin_password ]        || gen > secrets/admin_password
[ -s secrets/metabase_admin_password ] || echo "Mb-$(gen)" > secrets/metabase_admin_password
[ -n "${MB_APP_DB_PASSWORD:-}" ] || { setenv MB_APP_DB_PASSWORD "$(cat secrets/metabase_db_password)"; }
[ -n "${MB_RO_PASSWORD:-}" ]     || { setenv MB_RO_PASSWORD "$(gen)"; }
chmod 600 .env secrets/*; set -a; . ./.env; set +a
C="docker compose --env-file .env -f docker-compose.prod.yml"
B="$C exec -T backend"

$C up -d db redis-cache redis-queue metabase-db
$C up -d configurator && $C wait configurator >/dev/null 2>&1 || sleep 20
$C up -d backend
for i in $(seq 1 40); do $B true 2>/dev/null && break; sleep 3; done

if ! $B test -d "sites/$MIS_DOMAIN"; then
  $C exec -T -e ROOTPW="$(cat secrets/db_root_password)" -e ADMINPW="$(cat secrets/admin_password)" backend bash -c \
    "bench new-site '$MIS_DOMAIN' --mariadb-user-host-login-scope='%' --db-root-password \"\$ROOTPW\" --admin-password \"\$ADMINPW\" --install-app crm --install-app meptor_mis"
fi
$B bench --site "$MIS_DOMAIN" execute meptor_mis.setup.site.configure_site
$B bench --site "$MIS_DOMAIN" set-config host_name "https://$MIS_DOMAIN"
$B bench --site "$MIS_DOMAIN" set-config developer_mode 0
$B bench --site "$MIS_DOMAIN" migrate
$B bench --site "$MIS_DOMAIN" enable-scheduler
[ "${LOAD_DEMO:-0}" = "1" ] && $B bench --site "$MIS_DOMAIN" execute meptor_mis.demo.create_demo
$C up -d
echo "Waiting for health..."; for i in $(seq 1 60); do [ "$($C ps --format '{{.Health}}' frontend)" = "healthy" ] && break; sleep 5; done

# --- Metabase: read-only DB account (SELECT on mis_v_* only) + dashboards (default data set LIVE unless demo was loaded)
DBNAME=$($B python3 -c "import json;print(json.load(open('sites/$MIS_DOMAIN/site_config.json'))['db_name'])")
VIEWS="mis_v_leads mis_v_stage_history mis_v_milestones mis_v_income mis_v_payments mis_v_targets mis_v_campaigns mis_v_requirements mis_v_tasks"
SQL="CREATE USER IF NOT EXISTS 'metabase_ro'@'%' IDENTIFIED BY '${MB_RO_PASSWORD}'; ALTER USER 'metabase_ro'@'%' IDENTIFIED BY '${MB_RO_PASSWORD}'; ALTER USER 'metabase_ro'@'%' WITH MAX_USER_CONNECTIONS 10;"
for v in $VIEWS; do SQL="$SQL GRANT SELECT ON \`$DBNAME\`.\`$v\` TO 'metabase_ro'@'%';"; done
$C exec -T -e MYSQL_PWD="$(cat secrets/db_root_password)" db mariadb -uroot -e "$SQL FLUSH PRIVILEGES;"
for i in $(seq 1 60); do [ "$($C ps --format '{{.Health}}' metabase)" = "healthy" ] && break; sleep 5; done
docker run --rm --network meptor-mis-internal \
  -e MB_URL=http://metabase:3000 -e MB_ADMIN_EMAIL="admin@$MIS_DOMAIN" -e MB_ADMIN_PASSWORD="$(cat secrets/metabase_admin_password)" \
  -e MIS_DB_NAME="$DBNAME" -e MB_RO_PASSWORD="$MB_RO_PASSWORD" -e MB_DEFAULT_DATA_SET="$([ "${LOAD_DEMO:-0}" = 1 ] && echo DEMO || echo LIVE)" \
  -v "$ROOT/scripts/mis/metabase_provision.py:/p.py:ro" --entrypoint python3 "${APP_IMAGE:-meptor-mis:prod}" /p.py | sed 's#http://metabase:3000#(via SSH tunnel) http://localhost:3000#'

echo
echo "MIS site:  https://$MIS_DOMAIN   (user Administrator; password in prod/secrets/admin_password - create named users, then stop using it)"
echo "Metabase:  ssh -L 3000:localhost:3000 <server>  then http://localhost:3000  (admin@$MIS_DOMAIN, password in prod/secrets/metabase_admin_password)"
echo "Next: bash prod/scripts/healthcheck.sh ; bash prod/scripts/backup.sh ; install the cron entry from docs/PRODUCTION-DEPLOYMENT.md"
