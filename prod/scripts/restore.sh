#!/usr/bin/env bash
# Restores a backup made by backup.sh into a site. DESTRUCTIVE for the target site: it replaces its database and files.
# Usage:  bash prod/scripts/restore.sh <backup-dir> [--target-site SITE] [--with-metabase] --yes
# Default target = $MIS_DOMAIN. To rehearse safely, restore into a NEW site name (e.g. --target-site restoretest.localhost); a
# brand-new site must already exist (bench new-site) only for the encryption key; this script creates it when missing.
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd); cd "$ROOT/prod"; set -a; . ./.env; set +a
DIR=${1:?backup directory}; shift || true
TARGET=$MIS_DOMAIN; METABASE=0; YES=0
while [ $# -gt 0 ]; do case "$1" in --target-site) TARGET=$2; shift;; --with-metabase) METABASE=1;; --yes) YES=1;; esac; shift; done
[ $YES -eq 1 ] || { echo "Refusing without --yes. This replaces the database and files of site '$TARGET'."; exit 1; }
[ -d "$DIR" ] || { echo "no such directory $DIR"; exit 1; }
( cd "$DIR" && sha256sum -c SHA256SUMS >/dev/null ) && echo "checksums OK"
C="docker compose --env-file .env -f docker-compose.prod.yml"
SQL=$(ls "$DIR"/*-database.sql.gz | head -1); PUB=$(ls "$DIR"/*-files.tar 2>/dev/null | grep -v private | head -1 || true); PRIV=$(ls "$DIR"/*-private-files.tar 2>/dev/null | head -1 || true)
RDIR=/home/frappe/frappe-bench/sites/restore-in; $C exec -T backend mkdir -p $RDIR
for f in "$SQL" $PUB $PRIV; do $C cp "$f" "backend:$RDIR/$(basename "$f")"; done
ARGS="$RDIR/$(basename "$SQL")"; [ -n "$PUB" ] && ARGS="$ARGS --with-public-files $RDIR/$(basename "$PUB")"; [ -n "$PRIV" ] && ARGS="$ARGS --with-private-files $RDIR/$(basename "$PRIV")"
$C exec -T -e ROOTPW="$(cat secrets/db_root_password)" backend bash -c "bench --site '$TARGET' --force restore $ARGS --db-root-password \"\$ROOTPW\""
$C exec -T backend bash -c "rm -rf $RDIR; bench --site '$TARGET' migrate && bench --site '$TARGET' clear-cache"
if [ $METABASE -eq 1 ]; then
  $C stop metabase; $C exec -T metabase-db pg_restore -U metabase -d metabase --clean --if-exists < "$DIR/metabase-postgres.dump"; $C start metabase
fi
echo "Restore finished. If the site was restored onto a NEW server, also copy 'encryption_key' from the old site_config.json (password manager) into this site's site_config.json."
