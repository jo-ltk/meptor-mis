# Phase 9 — Gitleaks secret scanning (redacted), tracked working tree + git history. No secrets printed.
param([string]$OutDir = "docs/security/phase-9/evidence")
$env:PATH = [System.Environment]::GetEnvironmentVariable('PATH','User') + ';' + [System.Environment]::GetEnvironmentVariable('PATH','Machine')
gitleaks detect --source . --no-banner --redact --report-format json --report-path "$OutDir/gitleaks-git.json"   # git history
gitleaks detect --source . --no-banner --redact --report-format json --report-path "$OutDir/gitleaks-tree.json" --no-git `
  --exclude-dirs node_modules --exclude-dirs .next --exclude-dirs .git --exclude-dirs artifacts `
  --exclude '*.next-*' --exclude '.next-*'                                                                    # working tree (tracked + untracked project files)
Write-Output "Reports redacted; raw not copied. Scan git-tracked + history; filter build outputs."
