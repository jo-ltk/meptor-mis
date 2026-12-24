/**
 * CI-only: prepare the disposable PostgreSQL test database (meptor_mis_test).
 *
 * Runs PART 1 of docs/archive/artifacts/release-qa/postgres-test-setup.sql as the
 * PostgreSQL superuser, with the CHANGE_ME_* placeholders replaced from the
 * environment, then creates the meptor_auth role (the setup SQL's PART 2 grants
 * it Better Auth table access after migrations; the test harness applies PART 2).
 *
 * Required environment (CI-only dummy values are fine; never production ones):
 *   CI_PG_SUPERUSER_URL        postgres://postgres:<pw>@localhost:5432/meptor_mis_test
 *   CI_PG_MIGRATOR_PASSWORD    password for meptor_migrator
 *   CI_PG_APP_PASSWORD         password for meptor_app
 *   CI_PG_AUTH_PASSWORD        password for meptor_auth
 *   CI_PG_WEBHOOK_PASSWORD     password for meptor_webhook
 *
 * Refuses to run unless the connected database is meptor_mis_test (the setup
 * SQL enforces this too). Passwords are never printed.
 */
import fs from "node:fs"
import path from "node:path"
import postgres from "postgres"

const required = ["CI_PG_SUPERUSER_URL", "CI_PG_MIGRATOR_PASSWORD", "CI_PG_APP_PASSWORD", "CI_PG_AUTH_PASSWORD", "CI_PG_WEBHOOK_PASSWORD"]
for (const name of required) {
  if (!process.env[name]) {
    console.error(`Missing ${name}. See docs/CI-POSTGRES-E2E.md.`)
    process.exit(2)
  }
}

const url = new URL(process.env.CI_PG_SUPERUSER_URL)
if (decodeURIComponent(url.pathname.slice(1)) !== "meptor_mis_test") {
  console.error("Refusing to run: CI_PG_SUPERUSER_URL must target the disposable database meptor_mis_test.")
  process.exit(2)
}

const setupPath = path.resolve(process.cwd(), "docs/archive/artifacts/release-qa/postgres-test-setup.sql")
const setupSql = fs.readFileSync(setupPath, "utf8")
const part1 = setupSql
  .slice(0, setupSql.indexOf("PART-2-BEGIN"))
  .replaceAll("CHANGE_ME_MIGRATOR_PASSWORD", process.env.CI_PG_MIGRATOR_PASSWORD)
  .replaceAll("CHANGE_ME_APP_PASSWORD", process.env.CI_PG_APP_PASSWORD)
  .replaceAll("CHANGE_ME_WEBHOOK_PASSWORD", process.env.CI_PG_WEBHOOK_PASSWORD)
// The instructions at the top of the file mention CHANGE_ME_* themselves; only a real placeholder counts.
if (/CHANGE_ME_[A-Z]+_PASSWORD/.test(part1)) {
  console.error("Setup SQL still contains a CHANGE_ME_ placeholder; refusing to run.")
  process.exit(2)
}

const sql = postgres(process.env.CI_PG_SUPERUSER_URL, { max: 1, onnotice: () => {} })
try {
  await sql.unsafe(part1)
  // Better Auth role (created by add-auth-role.ps1 locally; PART 2 of the setup
  // SQL grants it table access after migrations). Webhook/auth also need CONNECT,
  // which PART 1 only grants to meptor_migrator and meptor_app.
  await sql.unsafe(`
    DO $$
    BEGIN
      IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'meptor_auth') THEN
        CREATE ROLE meptor_auth LOGIN PASSWORD '${process.env.CI_PG_AUTH_PASSWORD.replaceAll("'", "''")}'
          NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
      END IF;
    END $$;
    ALTER ROLE meptor_auth NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS;
    GRANT CONNECT ON DATABASE meptor_mis_test TO meptor_auth, meptor_webhook;
    GRANT USAGE ON SCHEMA public TO meptor_auth;
  `)
  console.log("Disposable PostgreSQL test database prepared (roles: meptor_migrator, meptor_app, meptor_auth, meptor_webhook).")
} finally {
  await sql.end()
}
