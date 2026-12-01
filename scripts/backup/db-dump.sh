#!/usr/bin/env bash
# Dump the Supabase database as three separate plain-SQL files with the Supabase CLI
# (same split as github.com/slowfound/supabase-database-backup):
#   roles.sql   cluster roles (no passwords)          supabase db dump --role-only
#   schema.sql  tables, functions, policies, grants   supabase db dump
#   data.sql    row data as COPY blocks               supabase db dump --data-only --use-copy --schema public,drizzle
#
# Data is limited to the app's own schemas (DATA_SCHEMAS). Supabase-managed schemas such as storage and auth are left
# out on purpose: their tables belong to platform roles (a restore as postgres is refused), and storage.objects rows
# without the files would make the separate Storage restore skip every file. Files and their records come back through
# the Storage backup (pnpm storage:backup --restore).
#
# Usage: SUPABASE_DB_URL=<session-pooler URL> bash scripts/backup/db-dump.sh <out-dir>
# The files contain personal data and password hashes: they must be encrypted (pack.sh) before leaving the machine.
set -euo pipefail

out=${1:?usage: db-dump.sh <out-dir>}
: "${SUPABASE_DB_URL:?SUPABASE_DB_URL is not set}"
command -v supabase >/dev/null || { echo "Supabase CLI not found on PATH." >&2; exit 2; }

umask 077
mkdir -p "$out"

echo "Dumping roles..."
supabase db dump --db-url "$SUPABASE_DB_URL" --role-only -f "$out/roles.sql"
echo "Dumping schema..."
supabase db dump --db-url "$SUPABASE_DB_URL" -f "$out/schema.sql"
echo "Dumping data..."
supabase db dump --db-url "$SUPABASE_DB_URL" --data-only --use-copy --schema "${DATA_SCHEMAS:-public,drizzle}" -f "$out/data.sql"

ls -l "$out"
