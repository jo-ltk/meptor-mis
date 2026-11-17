#!/usr/bin/env bash
# Creates the read-only MariaDB account for Metabase (SELECT on the mis_v_* views only) and provisions
# Metabase (admin, DB connection, questions, dashboards). Idempotent. Run inside WSL after 02-deploy.sh.
set -euo pipefail
ROOT=/mnt/d/works/IT/meptor/frappe-hr
STACK=$ROOT/stack
SITE=mis.localhost
set -a; . <(grep -E '^(MB_RO_PASSWORD|MB_ADMIN_PASSWORD)=' "$STACK/.env"); set +a
ROOTPW=$(docker inspect meptor-hr-db-1 --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^MYSQL_ROOT_PASSWORD=' | cut -d= -f2)
DBNAME=$(docker exec meptor-hr-backend-1 python3 -c "import json;print(json.load(open('sites/$SITE/site_config.json'))['db_name'])")
VIEWS="mis_v_leads mis_v_stage_history mis_v_milestones mis_v_income mis_v_payments mis_v_targets mis_v_campaigns mis_v_requirements mis_v_tasks"
SQL="CREATE USER IF NOT EXISTS 'metabase_ro'@'%' IDENTIFIED BY '${MB_RO_PASSWORD}';
ALTER USER 'metabase_ro'@'%' IDENTIFIED BY '${MB_RO_PASSWORD}';
ALTER USER 'metabase_ro'@'%' WITH MAX_USER_CONNECTIONS 10;"
for v in $VIEWS; do SQL="$SQL
GRANT SELECT ON \`${DBNAME}\`.\`${v}\` TO 'metabase_ro'@'%';"; done
SQL="$SQL
FLUSH PRIVILEGES;"
docker exec -i meptor-hr-db-1 mariadb -uroot -p"$ROOTPW" <<< "$SQL"
echo "metabase_ro grants:"; docker exec meptor-hr-db-1 mariadb -uroot -p"$ROOTPW" -e "SHOW GRANTS FOR 'metabase_ro'@'%'" | sed 's/IDENTIFIED BY.*//'

# provision through the Metabase API from inside the docker network
docker run --rm --network frappe_docker_default \
  -e MB_URL=http://metabase:3000 -e MB_ADMIN_EMAIL=mis.admin@example.com -e MB_ADMIN_PASSWORD="$MB_ADMIN_PASSWORD" \
  -e MIS_DB_NAME="$DBNAME" -e MB_RO_PASSWORD="$MB_RO_PASSWORD" -e MB_DEFAULT_DATA_SET="${MB_DEFAULT_DATA_SET:-DEMO}" \
  -v "$ROOT/scripts/mis/metabase_provision.py:/p.py:ro" --entrypoint python3 meptor-hrms:16 /p.py \
  | sed 's#http://metabase:3000#http://localhost:3000#'
grep -q 'Meptor MIS – Metabase' "$STACK/LOCAL-CREDENTIALS.txt" || printf '\n[Meptor MIS – Metabase]\nURL: http://localhost:3000\nUser: mis.admin@example.com\nPassword: %s\n' "$MB_ADMIN_PASSWORD" >> "$STACK/LOCAL-CREDENTIALS.txt"
