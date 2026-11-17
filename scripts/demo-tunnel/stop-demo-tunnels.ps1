# Stops ONLY the cloudflared processes recorded by start-demo-tunnels.ps1 (matched by PID + start time + process name).
$StateFile = Join-Path (Join-Path $env:LOCALAPPDATA 'MeptorDemoTunnel') 'state.json'
if (-not (Test-Path $StateFile)) { Write-Host 'No demo tunnels recorded.'; exit 0 }
$state = Get-Content $StateFile -Raw | ConvertFrom-Json
foreach ($t in @($state.tunnels)) {
  $p = Get-Process -Id $t.pid -ErrorAction SilentlyContinue
  if ($p -and $p.ProcessName -eq 'cloudflared' -and $p.StartTime.ToString('o') -eq $t.start) {
    Stop-Process -Id $p.Id -Force; Write-Host "Stopped $($t.name) tunnel (PID $($t.pid))."
  } else { Write-Host "$($t.name) tunnel already stopped." }
}
Remove-Item $StateFile -ErrorAction SilentlyContinue
