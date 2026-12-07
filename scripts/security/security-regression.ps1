# Phase 9 — security regression suite. Reconfirms baseline + independent checks. No production; disposable DB only.
$env:PATH = [System.Environment]::GetEnvironmentVariable('PATH','User') + ';' + [System.Environment]::GetEnvironmentVariable('PATH','Machine')
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot); Set-Location $repo
Write-Output "== typecheck =="; pnpm typecheck
Write-Output "== lint =="; pnpm lint
Write-Output "== unit =="; pnpm test
Write-Output "== real PostgreSQL =="; node scripts/with-env.mjs pg pnpm test:pg
Write-Output "== Phase9 independent PostgreSQL/RLS =="; node scripts/security/security-postgres-check.mjs
Write-Output "== Phase9 API =="; node scripts/security/api-security-check.mjs   # app must be running on authorised localhost
