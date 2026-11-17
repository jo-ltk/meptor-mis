#!/usr/bin/env bash
ROOT=/mnt/d/works/IT/meptor/frappe-hr
PW=$(grep '^MB_ADMIN_PASSWORD=' "$ROOT/stack/.env" | cut -d= -f2)
docker run --rm --network frappe_docker_default -e MB_URL=http://metabase:3000 -e MB_ADMIN_PASSWORD="$PW" \
  -v "$ROOT/scripts/mis/metabase_verify.py:/v.py:ro" --entrypoint python3 meptor-hrms:16 /v.py
