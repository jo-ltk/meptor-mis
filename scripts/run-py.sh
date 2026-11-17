#!/usr/bin/env bash
# Usage: run-py.sh <file.py> [function]  — copies a helper script into the backend container and runs it with bench execute.
set -euo pipefail
F="$1"; FN="${2:-run}"
docker cp "$F" meptor-hr-backend-1:/home/frappe/frappe-bench/apps/frappe/frappe/zz_meptor_tmp.py
docker exec meptor-hr-backend-1 bench --site meptor.localhost execute "frappe.zz_meptor_tmp.$FN"; rc=$?
docker exec -u root meptor-hr-backend-1 rm -f /home/frappe/frappe-bench/apps/frappe/frappe/zz_meptor_tmp.py
exit $rc
