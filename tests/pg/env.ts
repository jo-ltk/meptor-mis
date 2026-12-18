/**
 * Real-PostgreSQL test harness: configuration + safety guard. Never prints connection strings or passwords.
 *   TEST_DATABASE_URL         migration/owner role (meptor_migrator) on the disposable database meptor_mis_test
 *   TEST_DATABASE_APP_URL     restricted runtime role (meptor_app) on the SAME database
 *   TEST_DATABASE_AUTH_URL    auth role (meptor_auth) on the SAME database
 *   TEST_DATABASE_WEBHOOK_URL dedicated webhook role (meptor_webhook) on the SAME database (required for A-04 webhook security tests)
 * Values come from the process environment or from .env.test.local (git-ignored).
 */
import fs from "node:fs"
import path from "node:path"
import postgres from "postgres"

export const DISPOSABLE_DB = "meptor_mis_test"
export const DISPOSABLE_MARKER = "meptor-disposable-test-database"

function loadEnvFile() {
  const file = path.resolve(process.cwd(), ".env.test.local")
  if (!fs.existsSync(file)) return
  for (const line of fs.readFileSync(file, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*(TEST_DATABASE_URL|TEST_DATABASE_APP_URL|TEST_DATABASE_AUTH_URL|TEST_DATABASE_WEBHOOK_URL)\s*=\s*(.*?)\s*$/)
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2].replace(/^["']|["']$/g, "")
  }
}
loadEnvFile()

export const ownerUrl = process.env.TEST_DATABASE_URL
export const appUrl = process.env.TEST_DATABASE_APP_URL
export const authUrl = process.env.TEST_DATABASE_AUTH_URL
export const webhookUrl = process.env.TEST_DATABASE_WEBHOOK_URL
export const pgConfigured = Boolean(ownerUrl && appUrl && authUrl)

/** Pure checks on the two URLs (no connection). Returns problems; empty = acceptable. */
export function checkTargets(owner = ownerUrl, app = appUrl, auth = authUrl): string[] {
  const problems: string[] = []
  if (!owner) problems.push("TEST_DATABASE_URL is not set.")
  if (!app) problems.push("TEST_DATABASE_APP_URL is not set.")
  if (!auth) problems.push("TEST_DATABASE_AUTH_URL is not set.")
  if (!owner || !app || !auth) return problems
  let o: URL, a: URL, h: URL
  try {
    o = new URL(owner)
    a = new URL(app)
    h = new URL(auth)
  } catch {
    return ["A test database URL is not a valid URL."]
  }
  for (const [label, u] of [
    ["TEST_DATABASE_URL", o],
    ["TEST_DATABASE_APP_URL", a],
    ["TEST_DATABASE_AUTH_URL", h],
  ] as const) {
    if (!/^postgres(ql)?:$/.test(u.protocol)) problems.push(`${label} must be a postgres:// URL (PGlite is not accepted).`)
    if (decodeURIComponent(u.pathname.slice(1)) !== DISPOSABLE_DB) problems.push(`${label} must target the database "${DISPOSABLE_DB}".`)
  }
  if (decodeURIComponent(o.username) !== "meptor_migrator") problems.push("TEST_DATABASE_URL must use the meptor_migrator role.")
  if (decodeURIComponent(a.username) !== "meptor_app") problems.push("TEST_DATABASE_APP_URL must use the meptor_app role.")
  if (decodeURIComponent(h.username) !== "meptor_auth") problems.push("TEST_DATABASE_AUTH_URL must use the meptor_auth role.")
  const port = (u: URL) => u.port || "5432"
  if (o.hostname !== a.hostname || port(o) !== port(a)) problems.push("The owner and runtime URLs must point at the same host and port.")
  if (o.hostname !== h.hostname || port(o) !== port(h)) problems.push("All test URLs must point at the same host and port.")
  const local = ["localhost", "127.0.0.1", "::1", "[::1]"].includes(o.hostname)
  if (!local && process.env.TEST_DATABASE_ALLOW_REMOTE !== "true")
    problems.push("The test database is not on localhost. Set TEST_DATABASE_ALLOW_REMOTE=true only for a disposable managed database.")
  return problems
}

export function checkWebhookTarget(webhook = webhookUrl, owner = ownerUrl): string[] {
  const problems: string[] = []
  if (!webhook) return ["TEST_DATABASE_WEBHOOK_URL is not set (required for webhook security tests)."]
  if (!owner) return ["TEST_DATABASE_URL is not set."]
  let w: URL, o: URL
  try {
    w = new URL(webhook)
    o = new URL(owner)
  } catch {
    return ["A test database URL is not a valid URL."]
  }
  if (!/^postgres(ql)?:$/.test(w.protocol)) problems.push("TEST_DATABASE_WEBHOOK_URL must be a postgres:// URL (PGlite is not accepted).")
  if (decodeURIComponent(w.pathname.slice(1)) !== DISPOSABLE_DB)
    problems.push(`TEST_DATABASE_WEBHOOK_URL must target the database "${DISPOSABLE_DB}".`)
  if (decodeURIComponent(w.username) !== "meptor_webhook") problems.push("TEST_DATABASE_WEBHOOK_URL must use the meptor_webhook role.")
  const port = (u: URL) => u.port || "5432"
  if (o.hostname !== w.hostname || port(o) !== port(w)) problems.push("The webhook and owner URLs must point at the same host and port.")
  return problems
}

/** Connects (read-only queries) and proves the target is the disposable database and the roles are as designed. */
export async function verifyTargets(): Promise<void> {
  const problems = checkTargets(ownerUrl, appUrl)
  if (problems.length) throw new Error(`Refusing to run PostgreSQL tests:\n- ${problems.join("\n- ")}`)
  const owner = postgres(ownerUrl!, { max: 1, onnotice: () => {} })
  const app = postgres(appUrl!, { max: 1, onnotice: () => {} })
  const auth = postgres(authUrl!, { max: 1, onnotice: () => {} })
  try {
    const [o] =
      await owner`select current_database() as db, current_user as role, (select rolsuper from pg_roles where rolname = current_user) as su,
      shobj_description((select oid from pg_database where datname = current_database()), 'pg_database') as marker, version() as version`
    const [a] =
      await app`select current_database() as db, current_user as role, (select rolsuper from pg_roles where rolname = current_user) as su,
      (select rolbypassrls from pg_roles where rolname = current_user) as bypass`
    const [h] =
      await auth`select current_database() as db, current_user as role, (select rolsuper from pg_roles where rolname = current_user) as su,
      (select rolbypassrls from pg_roles where rolname = current_user) as bypass`
    const bad: string[] = []
    if (o.db !== DISPOSABLE_DB || a.db !== DISPOSABLE_DB || h.db !== DISPOSABLE_DB)
      bad.push("Connected database name is not the disposable test database.")
    if (o.marker !== DISPOSABLE_MARKER)
      bad.push("The database lacks the disposable marker. Run PART 1 of docs/archive/artifacts/release-qa/postgres-test-setup.sql.")
    if (o.role !== "meptor_migrator" || a.role !== "meptor_app" || h.role !== "meptor_auth")
      bad.push("Connected roles do not match the meptor_migrator/meptor_app/meptor_auth project identity.")
    if (o.su) bad.push("TEST_DATABASE_URL must not be a superuser; use meptor_migrator.")
    if (a.su || a.bypass) bad.push("TEST_DATABASE_APP_URL must be a non-superuser role without BYPASSRLS.")
    if (h.su || h.bypass) bad.push("TEST_DATABASE_AUTH_URL must be a non-superuser role without BYPASSRLS.")
    if (bad.length) throw new Error(`Refusing to run PostgreSQL tests:\n- ${bad.join("\n- ")}`)
    ;(globalThis as { __pgVersion?: string }).__pgVersion = String(o.version)
  } finally {
    await Promise.allSettled([owner.end(), app.end(), auth.end()])
  }
}

let verification: Promise<void> | undefined
/** Memoised: every destructive step awaits this, so nothing runs unless the target was proven disposable. */
export function ensureVerified() {
  verification ??= verifyTargets()
  return verification
}

// Clients are only ever built from the two explicit URLs, and only after the offline checks passed. postgres() with an
// undefined URL would silently fall back to localhost defaults, so that case is refused outright.
function client(url: string | undefined, max: number) {
  if (!url || checkTargets(ownerUrl, appUrl).length) throw new Error("PostgreSQL test target is not configured or not acceptable.")
  return postgres(url, { max, onnotice: () => {} })
}
export function ownerClient(max = 4) {
  return client(ownerUrl, max)
}
export function appClient(max = 5) {
  return client(appUrl, max)
}

export function webhookClient(max = 2) {
  const problems = [...checkTargets(ownerUrl, appUrl), ...checkWebhookTarget(webhookUrl, ownerUrl)]
  if (problems.length) throw new Error(`PostgreSQL webhook test target is not configured or not acceptable:\n- ${problems.join("\n- ")}`)
  return postgres(webhookUrl!, { max, onnotice: () => {} })
}

export async function ensureWebhookVerified(): Promise<void> {
  const problems = [...checkTargets(ownerUrl, appUrl), ...checkWebhookTarget(webhookUrl, ownerUrl)]
  if (problems.length) throw new Error(`Refusing to run webhook PostgreSQL tests:\n- ${problems.join("\n- ")}`)
  const w = postgres(webhookUrl!, { max: 1, onnotice: () => {} })
  try {
    const [r] =
      await w`select current_database() as db, current_user as role, (select rolsuper from pg_roles where rolname = current_user) as su, (select rolbypassrls from pg_roles where rolname = current_user) as bypass`
    const bad: string[] = []
    if (r.db !== DISPOSABLE_DB) bad.push("Webhook role connected database name is not the disposable test database.")
    if (r.role !== "meptor_webhook") bad.push("TEST_DATABASE_WEBHOOK_URL must connect as meptor_webhook.")
    if (r.su || r.bypass) bad.push("meptor_webhook must be a non-superuser role without BYPASSRLS.")
    if (bad.length) throw new Error(`Refusing to run webhook PostgreSQL tests:\n- ${bad.join("\n- ")}`)
  } finally {
    await w.end()
  }
}

/** Wipes everything in the disposable database (only after verifyTargets()). */
export async function resetSchema(owner: ReturnType<typeof ownerClient>) {
  await ensureVerified()
  await owner.unsafe("DROP SCHEMA IF EXISTS drizzle CASCADE")
  await owner.unsafe("DROP SCHEMA public CASCADE")
  await owner.unsafe("CREATE SCHEMA public")
  await owner.unsafe("GRANT USAGE ON SCHEMA public TO meptor_app")
}

export const part2Sql = () => {
  const text = fs.readFileSync(path.resolve(process.cwd(), "docs/archive/artifacts/release-qa/postgres-test-setup.sql"), "utf8")
  const marker = text.indexOf("PART-2-BEGIN")
  return text.slice(text.indexOf("\n", marker))
}
