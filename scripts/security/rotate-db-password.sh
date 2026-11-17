#!/usr/bin/env bash
# Rotates the MariaDB root password of the LOCAL stack. DRY RUN unless --apply is given. Never prints either password.
# What changes: root@% and root@localhost inside MariaDB, DB_PASSWORD in stack/.env, and the db container's env (recreated).
# What does NOT change: the per-site DB users (each site has its own random password in its site_config.json), so the HR and
# MIS sites keep working without edits. Port 3306 is not published, so the old value is only reachable inside the docker network.
set -euo pipefail
STACK=${STACK:-/mnt/d/works/IT/meptor/frappe-hr/stack}; P=meptor-hr
APPLY=0; [ "${1:-}" = "--apply" ] && APPLY=1
cd "$STACK"
OLD=$(grep '^DB_PASSWORD=' .env | cut -d= -f2-)
echo "[1] verify the current password works"
docker exec -e MYSQL_PWD="$OLD" ${P}-db-1 mariadb -uroot -e 'select 1' >/dev/null && echo "    ok"
if [ $APPLY -eq 0 ]; then
  echo "DRY RUN: would (2) back up stack/.env, (3) ALTER USER for root@'%' and root@'localhost', (4) rewrite DB_PASSWORD in .env,"
  echo "         (5) 'docker compose up -d db' to refresh the container env, (6) verify both sites. Re-run with --apply."; exit 0
fi
NEW=$(openssl rand -hex 16)
cp -p .env ".env.pre-rotation.$(date +%Y%m%d%H%M%S).bak"; chmod 600 .env.pre-rotation.*.bak
echo "[3] alter root users"
docker exec -i -e MYSQL_PWD="$OLD" ${P}-db-1 mariadb -uroot <<SQL
ALTER USER 'root'@'%' IDENTIFIED BY '${NEW}';
ALTER USER 'root'@'localhost' IDENTIFIED BY '${NEW}';
FLUSH PRIVILEGES;
SQL
echo "[4] update .env"
sed -i "s/^DB_PASSWORD=.*/DB_PASSWORD=${NEW}/" .env
echo "[5] refresh db container env"
docker compose -p $P -f docker-compose.yml -f compose.mis.yml up -d db >/dev/null
echo "[6] verify"
docker exec -e MYSQL_PWD="$NEW" ${P}-db-1 mariadb -uroot -e 'select 1' >/dev/null && echo "    new password works"
for s in mis.localhost meptor.localhost; do docker exec ${P}-backend-1 bench --site $s list-apps >/dev/null && echo "    site $s ok"; done
echo "Rotation complete. Update any copy of the old value held elsewhere (password manager, other machines)."
