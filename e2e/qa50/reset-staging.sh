#!/usr/bin/env bash
# QA50: wipe + re-migrate the DISPOSABLE staging database (meptor_mis_test, guarded by its marker), then start the
# production build on :3003. Never touches any other database. Run from the repository root.
set -euo pipefail
LOG="${QA50_SERVER_LOG:-test-results/qa50-server.log}"
if curl -s -o /dev/null http://localhost:3003/login; then
  echo "Port 3003 is still serving - stop the staging server first." >&2; exit 1
fi
npx tsx tests/pg/prepare-browser-db.ts
echo "DB reset. Start: MIS_PG_DIST_DIR=.next-qa50 node scripts/with-env.mjs pg npx next start --port 3003"; exit 0
for i in $(seq 1 60); do curl -s -o /dev/null -w "" http://localhost:3003/login && { echo "staging ready on :3003"; exit 0; }; sleep 1; done
echo "staging server did not start" >&2; exit 1
