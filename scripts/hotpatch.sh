#!/usr/bin/env bash
# Dev loop: copy the app source into the running backend + worker containers (the image is rebuilt at the end).
set -euo pipefail
SRC=/mnt/d/works/IT/meptor/frappe-hr/apps/meptor_recruitment/meptor_recruitment
for c in meptor-hr-backend-1 meptor-hr-queue-short-1 meptor-hr-queue-long-1 meptor-hr-scheduler-1; do
  docker cp "$SRC/." "$c:/home/frappe/frappe-bench/apps/meptor_recruitment/meptor_recruitment/"
done
docker exec meptor-hr-backend-1 bench --site meptor.localhost execute "${1:-meptor_recruitment.install.after_migrate}"
