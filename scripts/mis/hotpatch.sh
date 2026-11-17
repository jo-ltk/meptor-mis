#!/usr/bin/env bash
# Dev loop: copy meptor_mis source into the running containers (image is rebuilt by 02-deploy.sh).
set -euo pipefail
SRC=/mnt/d/works/IT/meptor/frappe-hr/apps/meptor_mis/meptor_mis
for c in meptor-hr-backend-1 meptor-hr-queue-short-1 meptor-hr-queue-long-1 meptor-hr-scheduler-1; do
  docker cp "$SRC/." "$c:/home/frappe/frappe-bench/apps/meptor_mis/meptor_mis/"
done
# /assets is image-local (not on the sites volume): refresh the copy nginx serves and the backend's
for c in meptor-hr-frontend-1 meptor-hr-backend-1; do
  docker exec "$c" bash -c "rm -rf /home/frappe/frappe-bench/assets/meptor_mis && mkdir -p /home/frappe/frappe-bench/assets/meptor_mis"
  docker cp "$SRC/public/." "$c:/home/frappe/frappe-bench/assets/meptor_mis/"
done
docker restart meptor-hr-backend-1 >/dev/null
