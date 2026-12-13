#!/usr/bin/env bash
# Checksum, compress and encrypt a backup folder.
#   1. writes SHA256SUMS (every file in the folder) inside the folder
#   2. tar + gzip, then GPG symmetric AES-256 (passphrase from BACKUP_ENCRYPTION_PASSPHRASE, never on the command line)
#   3. writes <name>.tar.gz.gpg.sha256 next to the encrypted file
#
# Usage: BACKUP_ENCRYPTION_PASSPHRASE=... bash scripts/backup/pack.sh <src-dir> <out-dir> <name>
# Output: <out-dir>/<name>.tar.gz.gpg and <out-dir>/<name>.tar.gz.gpg.sha256
set -euo pipefail

src=${1:?usage: pack.sh <src-dir> <out-dir> <name>}
out=${2:?usage: pack.sh <src-dir> <out-dir> <name>}
name=${3:?usage: pack.sh <src-dir> <out-dir> <name>}
: "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is not set}"
[ "${#BACKUP_ENCRYPTION_PASSPHRASE}" -ge 24 ] || { echo "BACKUP_ENCRYPTION_PASSPHRASE must be at least 24 characters." >&2; exit 2; }

umask 077
mkdir -p "$out"
archive="$out/$name.tar.gz.gpg"

(cd "$src" && find . -type f ! -name SHA256SUMS -print0 | sort -z | xargs -0 -r sha256sum > SHA256SUMS)
[ -s "$src/SHA256SUMS" ] || { echo "Nothing to pack in $src." >&2; exit 1; }

pass_file=$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/bk-pass.XXXXXX")
trap 'rm -f "$pass_file"' EXIT
printf '%s' "$BACKUP_ENCRYPTION_PASSPHRASE" > "$pass_file"

tar -C "$src" -czf - . \
  | gpg --batch --yes --quiet --pinentry-mode loopback --passphrase-file "$pass_file" \
        --symmetric --cipher-algo AES256 --s2k-digest-algo SHA512 --s2k-mode 3 --s2k-count 65011712 \
        --compress-algo none --output "$archive"

(cd "$out" && sha256sum "$name.tar.gz.gpg" > "$name.tar.gz.gpg.sha256")
echo "Encrypted archive: $archive ($(wc -c < "$archive" | tr -d ' ') bytes)"
