#!/usr/bin/env bash
# Builds the final image (base + meptor_recruitment), recreates the stack and installs india_payroll + meptor_recruitment on the site.
set -euo pipefail
ROOT=/mnt/d/works/IT/meptor/frappe-hr
STACK=$ROOT/stack
SITE=meptor.localhost
C="docker compose -p meptor-hr -f $STACK/docker-compose.yml"

docker build -t meptor-hrms:16 -f "$ROOT/build/Containerfile" "$ROOT/apps"
$C up -d --force-recreate
sleep 15
# sites/apps.txt lives on the persistent volume – register new apps there
for app in india_payroll meptor_recruitment; do
  docker exec meptor-hr-backend-1 bash -c "grep -qx $app sites/apps.txt || echo $app >> sites/apps.txt"
done
docker exec meptor-hr-backend-1 cat sites/apps.txt
for app in india_payroll meptor_recruitment; do
  if ! docker exec meptor-hr-backend-1 bench --site $SITE list-apps | grep -q "^$app"; then
    docker exec meptor-hr-backend-1 bench --site $SITE install-app $app
  fi
done
docker exec meptor-hr-backend-1 bench --site $SITE migrate
docker exec meptor-hr-backend-1 bench --site $SITE list-apps
$C restart backend queue-short queue-long scheduler
