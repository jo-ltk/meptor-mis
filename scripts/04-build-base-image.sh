#!/usr/bin/env bash
# Base image: frappe + erpnext + hrms + india-payroll (all version-16), official layered Containerfile.
set -euo pipefail
cd /opt/frappe_docker
cat > apps.json <<'EOF'
[
  { "url": "https://github.com/frappe/erpnext",       "branch": "version-16" },
  { "url": "https://github.com/frappe/hrms",          "branch": "version-16" },
  { "url": "https://github.com/frappe/india-payroll", "branch": "version-16" }
]
EOF
docker build \
  --build-arg=FRAPPE_PATH=https://github.com/frappe/frappe \
  --build-arg=FRAPPE_BRANCH=version-16 \
  --build-arg=CACHE_BUST="$(date +%s)" \
  --secret=id=apps_json,src=apps.json \
  --tag=meptor-base:16 \
  --file=images/layered/Containerfile .
docker image ls meptor-base
