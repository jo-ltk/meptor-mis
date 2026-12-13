# Phase 9.1 — attack-surface inventory (deterministic).
$repo = Split-Path -Parent (Split-Path -Parent $PSScriptRoot); Set-Location $repo
Write-Output "== routes =="; git ls-files 'src/app/api/**/route.ts' 'src/app/api/*/route.ts'
Write-Output "== server actions =="; git ls-files 'src/**/actions.ts' 'src/app/*-actions.ts' 'src/app/**/actions.ts' | ForEach-Object { if ((Get-Content $_ -Raw) -match '"use server"') { $_ } }
Write-Output "== pages =="; git ls-files 'src/app/**/page.tsx'
Write-Output "== migrations =="; git ls-files 'drizzle/*.sql'
Write-Output "== git status =="; git status --short
