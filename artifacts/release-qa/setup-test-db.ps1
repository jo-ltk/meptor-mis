# Sets up the disposable PostgreSQL test database meptor_mis_test (PART 1 of postgres-test-setup.sql only).
# Run from the project root in a normal PowerShell terminal:  .\artifacts\release-qa\setup-test-db.ps1
# Prompts privately for the postgres password. Never prints passwords. Does not run migrations or tests.
$ErrorActionPreference = 'Stop'
$psql = 'C:\Program Files\PostgreSQL\18\bin\psql.exe'
$db = 'meptor_mis_test'
$root = (Get-Location).Path
$sqlPath = Join-Path $root 'artifacts\release-qa\postgres-test-setup.sql'
$envPath = Join-Path $root '.env.test.local'
if (-not (Test-Path $psql)) { throw "psql not found at $psql" }
if (-not (Test-Path $sqlPath)) { throw "Run this from the project root (setup SQL not found)." }
if (Test-Path $envPath) { throw ".env.test.local already exists; refusing to overwrite. Move it away first." }
git check-ignore -q .env.test.local
if ($LASTEXITCODE -ne 0) { throw ".env.test.local is not Git-ignored; aborting." }

function Plain([securestring]$s) {
  $b = [Runtime.InteropServices.Marshal]::SecureStringToBSTR($s)
  try { [Runtime.InteropServices.Marshal]::PtrToStringBSTR($b) } finally { [Runtime.InteropServices.Marshal]::ZeroFreeBSTR($b) }
}
function NewPassword {
  $chars = [char[]](48..57 + 65..90 + 97..122)
  $bytes = New-Object byte[] 40
  [Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
  -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}
function Q($user, $pw, $sql) {
  $env:PGPASSWORD = $pw
  $out = & $psql -w -h localhost -p 5432 -U $user -d $db -Atq -v ON_ERROR_STOP=1 -c $sql 2>&1
  if ($LASTEXITCODE -ne 0) { throw "Query as $user failed: $(($out | Out-String) -replace $pw,'***')" }
  ($out | Out-String).Trim()
}

$adminPw = Plain (Read-Host 'postgres password (hidden)' -AsSecureString)
$tmp = $null
try {
  # Safety checks
  $info = Q 'postgres' $adminPw "select current_database() || '|' || (select rolsuper from pg_roles where rolname=current_user) || '|' || (select count(*) from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind in ('r','v','m','S','p'))"
  $p = $info.Split('|')
  if ($p[0] -ne $db) { throw "Connected to '$($p[0])', expected $db." }
  # text || boolean renders 'true'/'false' (not 't'/'f'); still strict: anything but 'true' aborts.
  if ($p[1] -ne 'true') { throw "postgres is not a superuser." }
  if ($p[2] -ne '0') { throw "Schema public is not empty ($($p[2]) objects). Aborting." }
  Write-Host "Safety checks passed: database=$db, superuser, public schema empty."

  $mig = NewPassword; $app = NewPassword
  # PART 1 only (everything before PART 2 marker); PART 2 runs after migrations.
  $sql = Get-Content $sqlPath -Raw
  $sql = $sql.Substring(0, $sql.IndexOf('-- ===== PART 2'))
  $sql = $sql.Replace('CHANGE_ME_MIGRATOR_PASSWORD', $mig).Replace('CHANGE_ME_APP_PASSWORD', $app)
  $tmp = Join-Path ([IO.Path]::GetTempPath()) ("meptor-setup-" + [guid]::NewGuid() + '.sql')
  [IO.File]::WriteAllText($tmp, $sql, (New-Object Text.UTF8Encoding($false)))

  $env:PGPASSWORD = $adminPw
  $out = & $psql -w -h localhost -p 5432 -U postgres -d $db -q -v ON_ERROR_STOP=1 -f $tmp 2>&1
  $code = $LASTEXITCODE
  Remove-Item $tmp -Force; $tmp = $null
  if ($code -ne 0) { throw "Setup SQL failed: $(($out | Out-String) -replace $mig,'***' -replace $app,'***')" }
  Write-Host "Setup SQL executed."

  $m = [uri]::EscapeDataString($mig); $a = [uri]::EscapeDataString($app)
  $content = "TEST_DATABASE_URL=postgres://meptor_migrator:$m@localhost:5432/$db`nTEST_DATABASE_APP_URL=postgres://meptor_app:$a@localhost:5432/$db`n"
  [IO.File]::WriteAllText($envPath, $content, (New-Object Text.UTF8Encoding($false)))
  Write-Host "Wrote .env.test.local (Git-ignored)."

  # Verification
  $mc = Q 'meptor_migrator' $mig "select current_user || ' ' || current_database()"
  $ac = Q 'meptor_app' $app "select current_user || ' ' || current_database()"
  Write-Host "Connect OK: $mc ; $ac"
  $attr = Q 'meptor_app' $app "select 'super=' || rolsuper || ' bypassrls=' || rolbypassrls || ' createdb=' || rolcreatedb || ' createrole=' || rolcreaterole || ' owned_objects=' || (select count(*) from pg_class where relowner = r.oid) || ' owns_schema=' || exists(select 1 from pg_namespace where nspname='public' and nspowner=r.oid) || ' owns_db=' || exists(select 1 from pg_database where datname=current_database() and datdba=r.oid) from pg_roles r where rolname='meptor_app'"
  Write-Host "meptor_app: $attr"
  $mattr = Q 'meptor_migrator' $mig "select 'super=' || rolsuper || ' bypassrls=' || rolbypassrls || ' owns_db=' || exists(select 1 from pg_database where datname=current_database() and datdba=r.oid) || ' comment=' || coalesce(shobj_description((select oid from pg_database where datname=current_database()),'pg_database'),'') from pg_roles r where rolname='meptor_migrator'"
  Write-Host "meptor_migrator: $mattr"
  $create = Q 'meptor_app' $app "select has_schema_privilege('public','CREATE')"
  Write-Host "meptor_app can CREATE in public: $create (expected f)"
  Write-Host "`nDONE. Setup succeeded. Not run: migrations, test:pg."
} finally {
  if ($tmp -and (Test-Path $tmp)) { Remove-Item $tmp -Force }
  Remove-Item Env:PGPASSWORD -ErrorAction SilentlyContinue
  $adminPw = $null; $mig = $null; $app = $null
}
