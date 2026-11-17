#!/usr/bin/env bash
# Builds the arm64 production image natively on the server (about 20-40 minutes, needs ~6 GB free disk and the 12 GB RAM).
# Run from the repository root:  bash prod/scripts/02-build-image.sh
set -euo pipefail
[ "$(uname -m)" = "aarch64" ] || { echo "Build on the arm64 server, not here ($(uname -m))."; exit 1; }
ROOT=$(cd "$(dirname "$0")/../.." && pwd)
FD=${FRAPPE_DOCKER_DIR:-$HOME/frappe_docker}
FD_REF=${FRAPPE_DOCKER_REF:-main}
if [ ! -d "$FD/.git" ]; then git clone https://github.com/frappe/frappe_docker "$FD"; fi
git -C "$FD" fetch --quiet origin && git -C "$FD" checkout --quiet "$FD_REF"

echo '[]' > /tmp/apps-empty.json          # layer 1 installs Frappe only; CRM and meptor_mis are added in layer 2
DOCKER_BUILDKIT=1 docker build --platform linux/arm64 \
  -f "$FD/images/layered/Containerfile" --build-arg FRAPPE_BRANCH=version-16 \
  --secret id=apps_json,src=/tmp/apps-empty.json -t meptor-frappe-base:16 "$FD"
docker build --platform linux/arm64 -f "$ROOT/build/Containerfile.prod" \
  --build-arg BASE_IMAGE=meptor-frappe-base:16 -t meptor-mis:prod "$ROOT/apps"

echo "Architecture check:"; docker image inspect meptor-mis:prod --format '{{.Architecture}} {{.Size}} bytes'
docker run --rm --entrypoint bash meptor-mis:prod -c './env/bin/python -c "import frappe,sys;print(\"frappe\",frappe.__version__,sys.version.split()[0])"; ls apps'
