# Phase 9 — OWASP ZAP passive baseline against an AUTHORISED LOCAL target only. No production. No active scan.
param([string]$TargetUrl = "http://localhost:3003", [string]$Out = "docs/security/phase-9/evidence/zap/zap-passive-baseline.html", [string]$ZapHome, [string]$JavaHome)
if ($TargetUrl -notmatch '^https?://(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$') { throw "Refusing non-local target: $TargetUrl" }
if ($JavaHome) { $env:PATH = "$JavaHome\bin;$env:PATH" }
$zap = if ($ZapHome) { "$ZapHome\zap.bat" } else { "zap.bat" }
New-Item -ItemType Directory -Force -Path (Split-Path $Out) | Out-Null
& $zap -cmd -port 8099 -quickurl $TargetUrl -quickout $Out
Write-Output "Verify target is disposable; manually confirm any ZAP alert (no auto-classification)."
