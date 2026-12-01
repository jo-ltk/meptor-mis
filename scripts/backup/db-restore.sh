#!/usr/bin/env bash
# Restore an unpacked roles/schema/data dump into an EMPTY target database and prove the result matches the dump.
# Follows Supabase's documented restore for CLI dumps (roles, schema, then data with triggers off), in one transaction.
#
# Usage: bash scripts/backup/db-restore.sh <unpacked-dir> <target-db-url>
#
# Safety guards (no override flag on purpose):
#   - the target URL must differ from SUPABASE_DB_URL (the backup source) when that is set
#   - the target's public schema must contain no tables, so an existing/production database is never written to
#   - a *.supabase.co / *.pooler.supabase.com target also needs ALLOW_SUPABASE_TARGET=1 (a NEW, empty project)
# Checks after restore: every table's row count equals the COPY block in data.sql, public policy count equals schema.sql.
set -euo pipefail

dir=${1:?usage: db-restore.sh <unpacked-dir> <target-db-url>}
target=${2:?usage: db-restore.sh <unpacked-dir> <target-db-url>}
fail() { echo "RESTORE FAILED: $*" >&2; exit 1; }
command -v psql >/dev/null || fail "psql not found on PATH"

for f in roles.sql schema.sql data.sql; do [ -s "$dir/$f" ] || fail "$dir/$f is missing or empty"; done

if [ -n "${SUPABASE_DB_URL:-}" ] && [ "$target" = "$SUPABASE_DB_URL" ]; then
  fail "target is the backup source database; restore only into a new, empty database"
fi
case "$target" in
  *supabase.co*|*pooler.supabase.com*)
    [ "${ALLOW_SUPABASE_TARGET:-}" = "1" ] || fail "target is a hosted Supabase database; set ALLOW_SUPABASE_TARGET=1 only for a NEW, empty project" ;;
esac

q() { psql "$target" --no-psqlrc --quiet --tuples-only --no-align --set ON_ERROR_STOP=1 --command "$1"; }

existing=$(q "select count(*) from pg_tables where schemaname = 'public'")
[ "$existing" = "0" ] || fail "target already has $existing table(s) in schema public; refusing to restore over existing data"

# Expected counts come from the dump itself (re-derived, so a tampered table-counts.tsv cannot hide anything).
MIN_TABLES=${MIN_TABLES:-1} bash "$(dirname "$0")/db-validate.sh" "$dir" >/dev/null

# schema.sql hands objects to the restored roles (e.g. ALTER TABLE ... OWNER TO "meptor_migrator"). Since PostgreSQL 16
# that needs membership in the role, and Supabase's "postgres" is not a superuser, so it fails with
# "must be able to SET ROLE". The restoring user created these roles in roles.sql (and so holds ADMIN on them):
# grant itself membership between the roles and the schema, inside the same transaction.
me=$(q "select current_user")
grants=$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/restore-grants.XXXXXX")
trap 'rm -f "$grants"' EXIT
restored_roles=$(sed -nE 's/^CREATE ROLE "?([^" ;]+)"?.*/\1/p' "$dir/roles.sql")
# Owners of objects in schema public (e.g. meptor_migrator) need CREATE there before the OWNER TO lines run; pg_dump
# restores schema privileges only at the end. Only these restored owner roles get it, exactly as in production
# (01-create-roles-supabase.sql); app roles never do.
# (|| true: dumps made with --no-owner, e.g. by the local "Back up now" button, have no OWNER TO lines at all.)
public_owners=$({ grep -E '^ALTER [A-Z ]+ "?public"?\.[^ ]+ OWNER TO ' "$dir/schema.sql" || true; } | sed -nE 's/.* OWNER TO "?([^" ;]+)"?;.*/\1/p' | sort -u)
for role in $restored_roles; do
  [ "$role" = "$me" ] && continue
  printf 'GRANT "%s" TO CURRENT_USER;\n' "$role"
  if printf '%s\n' "$public_owners" | grep -qx "$role"; then printf 'GRANT USAGE, CREATE ON SCHEMA "public" TO "%s";\n' "$role"; fi
done > "$grants"

echo "Restoring roles, schema and data into the target (single transaction)..."
start=$(date +%s)
psql "$target" --no-psqlrc --quiet --single-transaction --set ON_ERROR_STOP=1 \
  --file "$dir/roles.sql" \
  --file "$grants" \
  --file "$dir/schema.sql" \
  --command 'SET session_replication_role = replica' \
  --file "$dir/data.sql" >/dev/null
echo "Restore finished in $(( $(date +%s) - start )) s."

mismatches=0
checked=0
while IFS=$'\t' read -r table expected; do
  [ -n "$table" ] || continue
  actual=$(q "select count(*) from $table")
  checked=$((checked + 1))
  if [ "$actual" != "$expected" ]; then
    echo "MISMATCH $table: dump $expected rows, restored $actual" >&2
    mismatches=$((mismatches + 1))
  fi
done < "$dir/table-counts.tsv"

expected_policies=$(grep -cE '^CREATE POLICY .* ON "?public"?\.' "$dir/schema.sql" || true)
actual_policies=$(q "select count(*) from pg_policies where schemaname = 'public'")
no_rls=$(q "select count(*) from pg_tables where schemaname = 'public' and not rowsecurity")
restored_tables=$(q "select count(*) from pg_tables where schemaname = 'public'")

echo "Checked $checked table(s): $mismatches row-count mismatch(es)."
echo "Public tables restored: $restored_tables; policies: dump $expected_policies, restored $actual_policies; public tables without RLS: $no_rls."
[ "$expected_policies" = "$actual_policies" ] || fail "policy count differs"
[ "$mismatches" -eq 0 ] || fail "$mismatches table(s) have a different row count"

cat > "$dir/restore-result.env" <<EOF
RESTORED_TABLES=$restored_tables
CHECKED_TABLES=$checked
POLICIES=$actual_policies
PUBLIC_TABLES_WITHOUT_RLS=$no_rls
EOF
echo "Restore verified."
