# Starts the local Frappe stack (HR site + Meptor MIS site on Frappe CRM + Metabase) and opens it in the browser.
# The distro stays running after this script exits because C:\Users\joelt\.wslconfig sets [general] instanceIdleTimeout=-1.
# Usage: powershell -ExecutionPolicy Bypass -File D:\works\IT\meptor\frappe-hr\start-meptor-hr.ps1 [-Mis]
param([switch]$Mis)
wsl -d MeptorFrappe -u root -- bash -c "cd /mnt/d/works/IT/meptor/frappe-hr/stack && docker compose -p meptor-hr -f docker-compose.yml -f compose.mis.yml up -d"
Write-Host "Waiting for http://localhost:8080 ..."
for ($i = 0; $i -lt 40; $i++) {
  try { if ((Invoke-WebRequest -UseBasicParsing http://localhost:8080/login -TimeoutSec 5).StatusCode -eq 200) { break } } catch {}
  Start-Sleep -Seconds 3
}
Write-Host "HR site      : http://localhost:8080/app/hr"
Write-Host "Meptor MIS   : http://mis.localhost:8080/crm  (desk: http://mis.localhost:8080/app/meptor-mis)"
Write-Host "Metabase     : http://localhost:3000  (starts in ~1-2 minutes)"
if ($Mis) { Start-Process "http://mis.localhost:8080/crm" } else { Start-Process "http://localhost:8080/app/hr" }
