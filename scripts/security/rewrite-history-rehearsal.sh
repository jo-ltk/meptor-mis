#!/usr/bin/env bash
# REHEARSAL ONLY: clones the repo into a throwaway directory, removes the old DB root password from every commit with
# git-filter-repo, and proves it is gone. Never touches the real repo, never pushes. The secret is read from the running
# DB container and is never printed.
# Requires: git-filter-repo   (Ubuntu: sudo apt-get install git-filter-repo)
# NOTE: a rehearsal with `git filter-branch` did NOT remove the value reliably - use filter-repo.
set -euo pipefail
command -v git-filter-repo >/dev/null || { echo "git-filter-repo not installed (apt-get install git-filter-repo)"; exit 2; }
ROOT=${ROOT:-/mnt/d/works/IT/meptor/frappe-hr}
OLD=$(docker inspect meptor-hr-db-1 --format '{{range .Config.Env}}{{println .}}{{end}}' | grep '^MYSQL_ROOT_PASSWORD=' | cut -d= -f2)
[ -n "$OLD" ] || { echo "cannot read current value"; exit 1; }
W=$(mktemp -d); trap 'rm -rf "$W"' EXIT
git clone --quiet --no-local "$ROOT" "$W/r" && cd "$W/r"
count() { git rev-list --all | while read c; do git grep -qF -- "$OLD" "$c" 2>/dev/null && echo "$c"; done | wc -l; }
echo "before: commits containing the old value: $(count)"
printf '%s==>***REMOVED***\n' "$OLD" > "$W/replace.txt"
git filter-repo --force --replace-text "$W/replace.txt" >/dev/null 2>&1
echo "after : commits containing the old value: $(count)"
echo "commits: $(git rev-list --all | wc -l) (original repo: $(git -C "$ROOT" rev-list --all | wc -l))"
