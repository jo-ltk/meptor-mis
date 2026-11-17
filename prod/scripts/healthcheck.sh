#!/usr/bin/env bash
# Quick production health + exposure check. Exit code 0 = all good. Safe to run any time (read-only).
set -uo pipefail
ROOT=$(cd "$(dirname "$0")/../.." && pwd); cd "$ROOT/prod"; set -a; . ./.env; set +a
C="docker compose --env-file .env -f docker-compose.prod.yml"; fail=0
ok() { printf "  PASS  %s\n" "$1"; }; bad() { printf "  FAIL  %s\n" "$1"; fail=1; }
echo "containers:"; for s in $($C config --services); do
  st=$($C ps --format '{{.Service}} {{.State}} {{.Health}}' "$s" | head -1); case "$st" in *running*healthy*|*running*"") ok "$st";; *exited*0*) ok "$st (one-shot)";; *) [ "$s" = configurator ] && ok "$st" || bad "$st";; esac; done
echo "site:"; curl -fsS -o /dev/null "https://$MIS_DOMAIN/api/method/ping" && ok "https://$MIS_DOMAIN ping" || bad "https ping"
curl -fsS -o /dev/null -w "%{http_code}" "http://$MIS_DOMAIN/" | grep -qE "^(200|30[1-8])$" && ok "http redirects" || bad "http port 80"
echo "exposure (must all be closed from outside; checked locally on published ports):"
for p in 3306 6379 5432 9000 8000 8080; do (exec 3<>/dev/tcp/127.0.0.1/$p) 2>/dev/null && bad "port $p is listening on the host" || ok "port $p not published"; done
ss -ltn | awk '{print $4}' | grep -E ':3000$' | grep -qv '^127\.0\.0\.1:' && bad "Metabase 3000 listens on a public interface" || ok "Metabase only on loopback"
echo "backups:"; last=$(ls -1t backups 2>/dev/null | head -1); [ -n "$last" ] && [ -n "$(find "backups/$last" -mtime -2 2>/dev/null)" ] && ok "latest backup $last" || bad "no backup in the last 2 days"
echo "disk:"; df -h / | awk 'NR==2{print "  "$5" used on /"}'
exit $fail
