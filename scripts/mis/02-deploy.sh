#!/usr/bin/env bash
# Builds meptor-hrms:16 (base + Frappe CRM + meptor_recruitment + meptor_mis), recreates the existing
# meptor-hr stack with the MIS override (Metabase + host-based site routing) and creates/migrates the
# MIS site. Idempotent. The HR site (meptor.localhost) and its data are not touched.
# Run inside WSL:  bash /mnt/d/works/IT/meptor/frappe-hr/scripts/mis/02-deploy.sh
set -euo pipefail
ROOT=/mnt/d/works/IT/meptor/frappe-hr
STACK=$ROOT/stack
SITE=mis.localhost
C="docker compose -p meptor-hr -f $STACK/docker-compose.yml -f $STACK/compose.mis.yml"
B="docker exec meptor-hr-backend-1"

# --- secrets (local only, never committed)
grep -q '^MB_APP_DB_PASSWORD=' "$STACK/.env" || echo "MB_APP_DB_PASSWORD=$(openssl rand -hex 16)" >> "$STACK/.env"
grep -q '^MB_RO_PASSWORD=' "$STACK/.env" || echo "MB_RO_PASSWORD=$(openssl rand -hex 16)" >> "$STACK/.env"
grep -q '^MB_ADMIN_PASSWORD=' "$STACK/.env" || echo "MB_ADMIN_PASSWORD=Mb-$(openssl rand -hex 8)" >> "$STACK/.env"

if [ "${SKIP_BUILD:-0}" != "1" ]; then
  docker build -t meptor-hrms:16 -f "$ROOT/build/Containerfile" "$ROOT/apps"
fi
$C up -d --force-recreate --remove-orphans
for i in $(seq 1 60); do
  [ "$(docker inspect -f '{{.State.Status}}' meptor-hr-configurator-1 2>/dev/null)" = "exited" ] && break; sleep 3
done
sleep 5
$B cat sites/apps.txt

if ! $B test -d "sites/$SITE"; then
  ROOTPW=$(docker inspect meptor-hr-db-1 --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^MYSQL_ROOT_PASSWORD=' | cut -d= -f2)
  ADMINPW=$(openssl rand -base64 12 | tr -d '/+=')
  $B bench new-site "$SITE" --mariadb-user-host-login-scope='%' --db-root-password "$ROOTPW" \
     --admin-password "$ADMINPW" --install-app crm --install-app meptor_mis
  printf '\n[Meptor MIS â€“ Frappe CRM site]\nURL: http://mis.localhost:8080  (CRM UI: /crm, desk: /app/meptor-mis)\nUser: Administrator\nPassword: %s\n' \
     "$ADMINPW" >> "$STACK/LOCAL-CREDENTIALS.txt"
fi
$B bench --site "$SITE" execute meptor_mis.setup.site.configure_site
$B bench --site "$SITE" set-config allow_tests true
# Realtime: the socket server must verify sessions against gunicorn directly (the browser origin
# mis.localhost:8080 does not resolve inside the websocket container), and the browser reaches
# socket.io through nginx on 8080 – not on the internal port 9000 that the CRM SPA would otherwise use.
$B bench set-config -g webserver_host backend
$B bench set-config -gp webserver_port 8000
$B bench --site "$SITE" set-config -p socketio_port 8080
$B bench --site "$SITE" migrate
$B bench --site "$SITE" enable-scheduler
$B bench --site "$SITE" list-apps
$B bench --site meptor.localhost list-apps
$C restart backend queue-short queue-long scheduler websocket frontend
$C ps --format 'table {{.Name}}\t{{.Status}}'
