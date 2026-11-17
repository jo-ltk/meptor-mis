#!/usr/bin/env bash
# Starts the Frappe HR stack (frappe_docker docs/02-setup/06-setup-examples.md, Example 1: no proxy, containerised MariaDB + Redis)
# and creates the site with ERPNext + HRMS. Idempotent: safe to re-run.
set -euo pipefail
STACK=/mnt/d/works/IT/meptor/frappe-hr/stack      # generated config lives on D: (visible from Windows)
SITE=meptor.localhost
PROJECT=meptor-hr
mkdir -p "$STACK"
cd /opt/frappe_docker

if [ ! -f "$STACK/.env" ]; then
  DBPW=$(openssl rand -hex 16)
  cp example.env "$STACK/.env"
  sed -i "s/^DB_PASSWORD=.*/DB_PASSWORD=${DBPW}/" "$STACK/.env"
  cat >> "$STACK/.env" <<EOF

# --- Meptor local overrides ---
CUSTOM_IMAGE=meptor-hrms
CUSTOM_TAG=16
PULL_POLICY=never
FRAPPE_SITE_NAME_HEADER=${SITE}
HTTP_PUBLISH_PORT=8080
EOF
fi

docker compose --env-file "$STACK/.env" \
  -f compose.yaml \
  -f overrides/compose.mariadb.yaml \
  -f overrides/compose.redis.yaml \
  -f overrides/compose.noproxy.yaml \
  config > "$STACK/docker-compose.yml"
# 'compose config' writes resolved secrets into the file; it is tracked in git, so put the variable back.
sed -i -E 's/^(\s*MYSQL_ROOT_PASSWORD:).*/\1 ${DB_PASSWORD:?set DB_PASSWORD in stack\/.env}/' "$STACK/docker-compose.yml"

docker compose -p "$PROJECT" -f "$STACK/docker-compose.yml" up -d

# wait for configurator to finish
for i in $(seq 1 60); do
  state=$(docker inspect -f '{{.State.Status}}' "${PROJECT}-configurator-1" 2>/dev/null || echo missing)
  [ "$state" = "exited" ] && break; sleep 3
done

if ! docker compose -p "$PROJECT" -f "$STACK/docker-compose.yml" exec -T backend test -d "sites/${SITE}"; then
  ADMINPW=$(openssl rand -base64 12 | tr -d '/+=')
  DBPW=$(grep '^DB_PASSWORD=' "$STACK/.env" | cut -d= -f2)
  docker compose -p "$PROJECT" -f "$STACK/docker-compose.yml" exec -T backend \
    bench new-site "$SITE" --mariadb-user-host-login-scope='%' \
      --db-root-password "$DBPW" --admin-password "$ADMINPW" \
      --install-app erpnext --install-app hrms
  printf 'URL: http://localhost:8080\nUser: Administrator\nPassword: %s\n' "$ADMINPW" > "$STACK/LOCAL-CREDENTIALS.txt"
fi
docker compose -p "$PROJECT" -f "$STACK/docker-compose.yml" ps
