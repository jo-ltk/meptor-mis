#!/usr/bin/env bash
# Sanity-check a roles/schema/data dump set and write table-counts.tsv ("schema"."table" <TAB> rows, from the COPY blocks).
# Fails when a file is missing or empty, the schema has fewer than MIN_TABLES public tables, a COPY block is unterminated,
# or the dump contains pg_dump error text. table-counts.tsv is what the restore test compares against.
#
# Usage: MIN_TABLES=20 bash scripts/backup/db-validate.sh <dump-dir>
set -euo pipefail

dir=${1:?usage: db-validate.sh <dump-dir>}
min_tables=${MIN_TABLES:-20}
fail() { echo "VALIDATION FAILED: $*" >&2; exit 1; }

for f in roles.sql schema.sql data.sql; do
  [ -s "$dir/$f" ] || fail "$f is missing or empty"
done

if grep -qE '^(pg_dump|pg_dumpall): error' "$dir"/*.sql; then fail "dump contains pg_dump error output"; fi

public_tables=$(grep -cE '^CREATE TABLE (IF NOT EXISTS )?"?public"?\.' "$dir/schema.sql" || true)
[ "$public_tables" -ge "$min_tables" ] || fail "schema.sql has $public_tables public tables, expected at least $min_tables"

policies=$(grep -cE '^CREATE POLICY .* ON "?public"?\.' "$dir/schema.sql" || true)
grep -q '__drizzle_migrations' "$dir/schema.sql" || echo "WARNING: drizzle migration history table not found in schema.sql" >&2

# One output line per COPY block; COPY text format escapes newlines, so one line == one row.
awk '
  /^COPY .* FROM stdin;$/ { t = $2; n = 0; inb = 1; next }
  inb && /^\\\.$/          { print t "\t" n; inb = 0; next }
  inb                      { n++ }
  END { if (inb) { print "unterminated COPY block for " t > "/dev/stderr"; exit 3 } }
' "$dir/data.sql" > "$dir/table-counts.tsv" || fail "data.sql has an unterminated COPY block"

copy_tables=$(wc -l < "$dir/table-counts.tsv" | tr -d ' ')
total_rows=$(awk -F'\t' '{ s += $2 } END { print s + 0 }' "$dir/table-counts.tsv")
[ "$copy_tables" -gt 0 ] || fail "data.sql contains no COPY blocks"
grep -qE '"?public"?\.' "$dir/table-counts.tsv" || fail "data.sql contains no public tables"

cat > "$dir/validation.env" <<EOF
PUBLIC_TABLES=$public_tables
PUBLIC_POLICIES=$policies
DATA_TABLES=$copy_tables
DATA_ROWS=$total_rows
EOF
echo "Validation passed: $public_tables public tables, $policies public policies, $copy_tables tables with data blocks, $total_rows rows."
