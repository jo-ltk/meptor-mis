# Adds the Better-Auth-only role meptor_auth to the disposable DB meptor_mis_test and appends TEST_DATABASE_AUTH_URL to .env.test.local.
# Run from project root:  .\artifacts\release-qa\add-auth-role.ps1   (prompts for the postgres password, hidden; prints no secrets)
$ErrorActionPreference = 'Stop'
$psql = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'; $db = 'meptor_mis_test'; $envPath = Join-Path (Get-Location).Path '.env.test.local'
if (-not (Test-Path $envPath)) { throw '.env.test.local missing; run setup-test-db.ps1 first.' }
if (Select-String -Path $envPath -Pattern '^TEST_DATABASE_AUTH_URL=' -Quiet) { throw 'TEST_DATABASE_AUTH_URL already present.' }
$b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR((Read-Host 'postgres password (hidden)' -AsSecureString))
$admin = [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b); [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b)
$chars = [char[]](48..57 + 65..90 + 97..122); $bytes = New-Object byte[] 40
[Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
$pw = -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
$tmp = Join-Path ([IO.Path]::GetTempPath()) ("meptor-auth-" + [guid]::NewGuid() + '.sql')
try {
  $env:PGPASSWORD = $admin
  $chk = & $psql -w -h localhost -p 5432 -U postgres -d $db -Atq -c "select current_database() || '|' || (select shobj_description(oid,'pg_database') from pg_database where datname=current_database())" 2>&1
  if (($chk | Out-String).Trim() -ne "$db|meptor-disposable-test-database") { throw 'Not the disposable test database; aborting.' }
  $sql = @"
DO `$`$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname='meptor_auth') THEN
    CREATE ROLE meptor_auth LOGIN PASSWORD '$pw' NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
  ELSE RAISE EXCEPTION 'meptor_auth already exists'; END IF;
END `$`$;
GRANT CONNECT ON DATABASE $db TO meptor_auth;
GRANT USAGE ON SCHEMA public TO meptor_auth;
"@
  [IO.File]::WriteAllText($tmp, $sql, (New-Object Text.UTF8Encoding($false)))
  $out = & $psql -w -h localhost -p 5432 -U postgres -d $db -q -v ON_ERROR_STOP=1 -f $tmp 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Failed: $(($out | Out-String) -replace $pw,'***')" }
  [IO.File]::AppendAllText($envPath, "TEST_DATABASE_AUTH_URL=postgres://meptor_auth:$([uri]::EscapeDataString($pw))@localhost:5432/$db`n")
  Write-Host 'meptor_auth created and TEST_DATABASE_AUTH_URL added. Done.'
} finally { if (Test-Path $tmp) { Remove-Item $tmp -Force }; Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue }
