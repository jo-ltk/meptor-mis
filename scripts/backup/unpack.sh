#!/usr/bin/env bash
# Verify, decrypt and extract an archive made by pack.sh, then check every file against SHA256SUMS.
#
# Usage: BACKUP_ENCRYPTION_PASSPHRASE=... bash scripts/backup/unpack.sh <name>.tar.gz.gpg <dest-dir>
# <dest-dir> must not exist or be empty. The extracted files are plaintext: delete them when done.
set -euo pipefail

archive=${1:?usage: unpack.sh <archive.tar.gz.gpg> <dest-dir>}
dest=${2:?usage: unpack.sh <archive.tar.gz.gpg> <dest-dir>}
: "${BACKUP_ENCRYPTION_PASSPHRASE:?BACKUP_ENCRYPTION_PASSPHRASE is not set}"
[ -s "$archive" ] || { echo "$archive is missing or empty." >&2; exit 2; }

if [ -f "$archive.sha256" ]; then
  (cd "$(dirname "$archive")" && sha256sum --check --strict "$(basename "$archive").sha256")
else
  echo "WARNING: no $archive.sha256 next to the archive; skipping the outer checksum." >&2
fi

umask 077
mkdir -p "$dest"
[ -z "$(ls -A "$dest")" ] || { echo "$dest is not empty; refusing to extract into it." >&2; exit 2; }

pass_file=$(mktemp "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/bk-pass.XXXXXX")
trap 'rm -f "$pass_file"' EXIT
printf '%s' "$BACKUP_ENCRYPTION_PASSPHRASE" > "$pass_file"

# GPG checks the archive's integrity (MDC) and fails on a wrong passphrase or tampering.
gpg --batch --quiet --pinentry-mode loopback --passphrase-file "$pass_file" --decrypt "$archive" | tar -C "$dest" -xzf -

(cd "$dest" && sha256sum --check --strict --quiet SHA256SUMS)
echo "Decrypted and verified $(wc -l < "$dest/SHA256SUMS" | tr -d ' ') file(s) into $dest"
