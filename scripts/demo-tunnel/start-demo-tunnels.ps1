<#
 Starts two Cloudflare Quick Tunnels for the Meptor MIS demo:
   1. Frappe (port 8080)  -> Host header forced to mis.localhost  (MIS/CRM site only, never the HR site)
   2. Metabase (port 3000)
 Both are protected with Cloudflare's email allow-list (--allowed-mail). The apps' own logins stay enabled.
 Nothing secret is written to the repo: logs and PID state live in %LOCALAPPDATA%\MeptorDemoTunnel.

 Usage:
   powershell -ExecutionPolicy Bypass -File start-demo-tunnels.ps1 -AllowedEmails a@x.com,b@y.com
   (or set env var MEPTOR_DEMO_EMAILS="a@x.com,b@y.com")
 Ctrl+C in this window stops both tunnels. Or run stop-demo-tunnels.ps1 from another window.
#>
param(
  [string[]]$AllowedEmails,
  [string]$MisHost = 'mis.localhost',
  [int]$FrappePort = 8080,
  [int]$MetabasePort = 3000,
  [string]$Distro = 'MeptorFrappe'
)
$ErrorActionPreference = 'Stop'
$StateDir = Join-Path $env:LOCALAPPDATA 'MeptorDemoTunnel'
$StateFile = Join-Path $StateDir 'state.json'
New-Item -ItemType Directory -Force $StateDir | Out-Null

function Fail($m) { Write-Host "ERROR: $m" -ForegroundColor Red; exit 1 }

# --- 1. allow-list (mandatory: never start an unprotected tunnel) ---
if (-not $AllowedEmails -and $env:MEPTOR_DEMO_EMAILS) { $AllowedEmails = $env:MEPTOR_DEMO_EMAILS }
$AllowedEmails = @($AllowedEmails | ForEach-Object { $_ -split '[,;\s]+' } | Where-Object { $_ } | Select-Object -Unique)
if ($AllowedEmails.Count -eq 0) { Fail 'No approved emails given. Pass -AllowedEmails a@x.com,b@y.com (refusing to start an unprotected tunnel).' }
foreach ($e in $AllowedEmails) { if ($e -notmatch '^(\*@)?[^@\s]+@[^@\s]+\.[^@\s]+$|^\*@[^@\s]+\.[^@\s]+$') { Fail "Invalid email/domain pattern: $e" } }
$emailArg = $AllowedEmails -join ','

# --- 2. already running? ---
if (Test-Path $StateFile) {
  $old = Get-Content $StateFile -Raw | ConvertFrom-Json
  $alive = @($old.tunnels | Where-Object { Get-Process -Id $_.pid -ErrorAction SilentlyContinue })
  if ($alive.Count) { Fail "Tunnels already running (state: $StateFile). Run stop-demo-tunnels.ps1 first." }
}

# --- 3. cloudflared ---
$cf = (Get-Command cloudflared -ErrorAction SilentlyContinue).Source
if (-not $cf) { $cf = @("$env:ProgramFiles\cloudflared\cloudflared.exe", "${env:ProgramFiles(x86)}\cloudflared\cloudflared.exe") | Where-Object { Test-Path $_ } | Select-Object -First 1 }
if (-not $cf) { Fail 'cloudflared not found. Install: winget install --id Cloudflare.cloudflared' }
if (-not ((& $cf tunnel --url http://x --help 2>&1 | Out-String) -match '--allowed-mail')) { Fail 'This cloudflared lacks --allowed-mail. Update: winget upgrade Cloudflare.cloudflared' }

# --- 4. MIS stack running? ---
Write-Host 'Checking MIS stack...'
try { $running = (wsl -d $Distro -u root -- docker ps --format '{{.Names}}' 2>$null) -join ' ' } catch { Fail "WSL distro '$Distro' not reachable: $_" }
foreach ($c in 'meptor-hr-frontend-1', 'meptor-hr-backend-1', 'meptor-hr-metabase-1') {
  if ($running -notmatch [regex]::Escape($c)) { Fail "Container $c is not running. Start it with: powershell -ExecutionPolicy Bypass -File D:\works\IT\meptor\frappe-hr\start-meptor-hr.ps1 -Mis" }
}
$code = & curl.exe -s -o NUL -w '%{http_code}' -H "Host: $MisHost" "http://127.0.0.1:$FrappePort/login" --max-time 15
if ($code -ne '200') { Fail "MIS site did not answer 200 on /login with Host: $MisHost (got $code)." }
$code = & curl.exe -s -o NUL -w '%{http_code}' "http://localhost:$MetabasePort/api/health" --max-time 15
if ($code -ne '200') { Fail "Metabase health check failed (got $code). It needs 1-2 minutes after stack start." }
Write-Host 'Stack OK.' -ForegroundColor Green

# --- 5. start tunnels ---
function Start-Quick($name, $url, $extra) {
  $log = Join-Path $StateDir "$name.log"
  Remove-Item $log -ErrorAction SilentlyContinue
  $args = @('tunnel', '--no-autoupdate', '--url', $url, '--allowed-mail', $emailArg) + $extra
  $p = Start-Process -FilePath $cf -ArgumentList $args -WindowStyle Hidden -PassThru -RedirectStandardError $log -RedirectStandardOutput (Join-Path $StateDir "$name.out.log")
  $link = $null
  for ($i = 0; $i -lt 60 -and -not $link; $i++) {
    Start-Sleep -Seconds 1
    if ($p.HasExited) { Fail "$name tunnel exited early. See $log" }
    if (Test-Path $log) { $m = [regex]::Match((Get-Content $log -Raw), 'https://[a-z0-9-]+\.trycloudflare\.com'); if ($m.Success) { $link = $m.Value } }
  }
  if (-not $link) { Stop-Process -Id $p.Id -Force; Fail "$name tunnel gave no public URL within 60s. See $log" }
  [pscustomobject]@{ name = $name; pid = $p.Id; start = $p.StartTime.ToString('o'); url = $link; log = $log }
}

$started = @()
function Save-State { @{ tunnels = $started; emails = $AllowedEmails } | ConvertTo-Json -Depth 4 | Set-Content $StateFile -Encoding utf8 }
try {
  $started += Start-Quick 'frappe' "http://127.0.0.1:$FrappePort" @('--http-host-header', $MisHost); Save-State
  $started += Start-Quick 'metabase' "http://localhost:$MetabasePort" @(); Save-State
} catch { & "$PSScriptRoot\stop-demo-tunnels.ps1"; throw }

$f = ($started | Where-Object name -eq 'frappe').url; $m = ($started | Where-Object name -eq 'metabase').url
Write-Host ''
Write-Host '================ MEPTOR MIS DEMO LINKS ================' -ForegroundColor Cyan
Write-Host "CRM       : $f/crm"
Write-Host "MIS       : $f/app/meptor-mis"
Write-Host "Metabase  : $m"
Write-Host "Allowed   : $($AllowedEmails -join ', ')   (Cloudflare email code, then the app's own login)"
Write-Host '=======================================================' -ForegroundColor Cyan
Write-Host 'Links change on every restart. Press Ctrl+C (or run stop-demo-tunnels.ps1) to stop.'

try {
  while ($true) {
    Start-Sleep -Seconds 5
    foreach ($t in $started) { if (-not (Get-Process -Id $t.pid -ErrorAction SilentlyContinue)) { Write-Host "Tunnel '$($t.name)' died. See $($t.log)" -ForegroundColor Red; throw "tunnel $($t.name) exited" } }
  }
} finally { & "$PSScriptRoot\stop-demo-tunnels.ps1" }
