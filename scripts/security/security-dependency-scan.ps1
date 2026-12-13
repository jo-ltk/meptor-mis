# Phase 9 — dependency scanning (official tools; no AI; no untrusted binaries; no TLS-verify disable).
param([string]$OutDir = "docs/security/phase-9/evidence")
$env:PATH = [System.Environment]::GetEnvironmentVariable('PATH','User') + ';' + [System.Environment]::GetEnvironmentVariable('PATH','Machine')
trivy fs --scanners vuln,secret,misconfig --format json --output "$OutDir/trivy-raw.json" --skip-dirs node_modules,.next,.git,artifacts .
osv-scanner scan source --lockfile pnpm-lock.yaml --format json --output "$OutDir/osv-raw.json"
pnpm audit --prod --json > "$OutDir/pnpm-audit-prod.json" 2>$null
Write-Output "Sanitize raw outputs before committing; secret match strings must NOT enter the repo."
