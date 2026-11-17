#!/usr/bin/env bash
# Builds meptor-crm-base:16 = meptor-base:16 + Frappe CRM (main). Run inside WSL MeptorFrappe.
set -euo pipefail
ROOT=/mnt/d/works/IT/meptor/frappe-hr
docker build --progress=plain -t meptor-crm-base:16 -f "$ROOT/build/Containerfile.crm" "$ROOT/build"
docker run --rm --entrypoint bash meptor-crm-base:16 -c 'cat assets/crm-commit.txt; ls apps; grep -m1 __version__ apps/crm/crm/__init__.py'
