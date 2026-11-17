#!/usr/bin/env bash
# Backs up: MIS site database + files (bench backup), Metabase Postgres, and the config needed to rebuild (not the secrets).
# Output: prod/backups/<timestamp>/ (git-ignored, chmod 700). Keeps the newest $KEEP_DAYS days (default 14).
# Optional off-site copy: set RCLONE_REMOTE (e.g. oci:meptor-backups) and install rclone; files are encrypted first when AGE_RECIPIENT is set.
# Usage: bash prod/scripts/backup.sh          (cron: 30 2 * * *  cd /path/to/repo && bash prod/scripts/backup.sh >> prod/backups/backup.log 2>&1)
set -euo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd); cd "$ROOT/prod"
umask 077; set -a; . ./.env; set +a
C="docker compose --env-file .env -f docker-compose.prod.yml"
TS=$(date +%Y%m%d_%H%M%S); OUT="backups/$TS"; mkdir -p "$OUT"; chmod 700 backups "$OUT"

$C exec -T backend bench --site "$MIS_DOMAIN" backup --with-files >/dev/null
SITE_DIR=/home/frappe/frappe-bench/sites/$MIS_DOMAIN/private/backups
for f in $($C exec -T backend sh -c "ls -t $SITE_DIR | head -4" | tr -d '\r'); do
  $C cp "backend:$SITE_DIR/$f" "$OUT/$f"
done
$C exec -T metabase-db pg_dump -U metabase -d metabase -Fc > "$OUT/metabase-postgres.dump"
$C exec -T backend sh -c "cat sites/$MIS_DOMAIN/site_config.json | python3 -c 'import json,sys;d=json.load(sys.stdin);[d.pop(k,None) for k in (\"db_password\",\"encryption_key\")];print(json.dumps(d,indent=1))'" > "$OUT/site_config.redacted.json"
# The site encryption key is REQUIRED to read encrypted Password fields after a restore. Keep it in the password manager:
echo "NOTE: this folder contains site_config_backup.json, which holds the site encryption key. Keep the folder private (chmod 700); only the age-encrypted archive may leave the server." > "$OUT/README.txt"
( cd "$OUT" && sha256sum * > SHA256SUMS )

if [ -n "${AGE_RECIPIENT:-}" ] && command -v age >/dev/null; then
  tar -C backups -cf - "$TS" | age -r "$AGE_RECIPIENT" > "backups/$TS.tar.age"
fi
if [ -n "${RCLONE_REMOTE:-}" ] && command -v rclone >/dev/null; then
  if [ -f "backups/$TS.tar.age" ]; then rclone copy "backups/$TS.tar.age" "$RCLONE_REMOTE"; else echo "Off-site copy skipped: set AGE_RECIPIENT so data is encrypted before upload."; fi
fi
find backups -mindepth 1 -maxdepth 1 -mtime +"${KEEP_DAYS:-14}" -exec rm -rf {} +
echo "Backup complete: $OUT ($(du -sh "$OUT" | cut -f1))"
