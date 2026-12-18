/**
 * Production environment audit (pure function, no I/O). Used by `pnpm env:check` and the tests.
 * Mirrors what the source code actually reads (see docs/DEPLOYMENT.md, section "Environment variables").
 */
export type EnvFinding = { level: "error" | "warn"; name: string; message: string }
type Env = Record<string, string | undefined>

const PLACEHOLDER = /replace|change[-_ ]?me|example|your[-_ ]|xxx|todo|<.*>/i

function parseUrl(v: string | undefined) {
  try {
    return v ? new URL(v) : null
  } catch {
    return null
  }
}
// Supabase pooler user names look like "meptor_app.<project-ref>": the role is the part before the dot.
const roleOf = (u: URL) => decodeURIComponent(u.username).split(".")[0]

export function auditProductionEnv(env: Env): EnvFinding[] {
  const out: EnvFinding[] = []
  const err = (name: string, message: string) => out.push({ level: "error", name, message })
  const warn = (name: string, message: string) => out.push({ level: "warn", name, message })

  // Database (runtime role) ---------------------------------------------------------------------------------------
  const db = parseUrl(env.DATABASE_URL)
  if (!env.DATABASE_URL) err("DATABASE_URL", "Missing. Use a PostgreSQL URL for the restricted role meptor_app.")
  else if (env.DATABASE_URL.startsWith("pglite:") || !db || !/^postgres(ql)?:$/.test(db.protocol))
    err("DATABASE_URL", "Must be a postgresql:// URL (PGlite is for local development only).")
  else {
    if (roleOf(db) !== "meptor_app")
      err("DATABASE_URL", `Must connect as the restricted role meptor_app (found "${roleOf(db)}"). Never use postgres or the owner role.`)
    if (PLACEHOLDER.test(env.DATABASE_URL)) err("DATABASE_URL", "Still contains a placeholder value.")
    if (db.port === "6543")
      err(
        "DATABASE_URL",
        "Port 6543 is transaction-pooling mode and is not supported by this runtime: Postgres.js pipelines queries used by Drizzle transactions. Use the session pooler on port 5432 until the runtime driver is changed and verified.",
      )
    else
      warn(
        "DATABASE_URL",
        `Port ${db.port || "5432"}: keep the current Postgres.js runtime on a direct or session-mode connection; do not use transaction-pooling mode until a compatible driver is deployed.`,
      )
  }
  const auth = parseUrl(env.AUTH_DATABASE_URL)
  if (!env.AUTH_DATABASE_URL) err("AUTH_DATABASE_URL", "Missing. Better Auth must use the separate role meptor_auth.")
  else if (!auth || !/^postgres(ql)?:$/.test(auth.protocol)) err("AUTH_DATABASE_URL", "Must be a postgresql:// URL.")
  else {
    if (roleOf(auth) !== "meptor_auth") err("AUTH_DATABASE_URL", `Must connect as meptor_auth (found "${roleOf(auth)}").`)
    if (env.AUTH_DATABASE_URL === env.DATABASE_URL) err("AUTH_DATABASE_URL", "Must differ from DATABASE_URL (separate role).")
    if (PLACEHOLDER.test(env.AUTH_DATABASE_URL)) err("AUTH_DATABASE_URL", "Still contains a placeholder value.")
    if (auth.port === "6543")
      err(
        "AUTH_DATABASE_URL",
        "Port 6543 is transaction-pooling mode and is not supported by the current Better Auth Postgres.js client. Use a direct or session-mode connection until a compatible auth client is deployed and verified.",
      )
  }
  if (env.DATABASE_MIGRATION_URL)
    err(
      "DATABASE_MIGRATION_URL",
      "Must NOT be set on the web server. The owner password belongs only on the machine that runs `pnpm db:migrate`.",
    )
  if (
    !env.DATABASE_IDENTITY_HMAC_KEY ||
    !/^[a-fA-F0-9]{64,}$/.test(env.DATABASE_IDENTITY_HMAC_KEY) ||
    env.DATABASE_IDENTITY_HMAC_KEY.length % 2 !== 0
  )
    err(
      "DATABASE_IDENTITY_HMAC_KEY",
      "Required: a server-only hexadecimal key of at least 32 random bytes, also provisioned to the owner-only PostgreSQL verification-key table.",
    )
  if (env.DATABASE_IDENTITY_KEY_ID && !/^[A-Za-z0-9_-]{1,64}$/.test(env.DATABASE_IDENTITY_KEY_ID))
    err(
      "DATABASE_IDENTITY_KEY_ID",
      "Use 1-64 letters, digits, underscores or hyphens; it must match the provisioned PostgreSQL verification-key row.",
    )
  if (env.AUTO_MIGRATE === "true") err("AUTO_MIGRATE", "Must not be true in production; run migrations from a trusted machine.")
  if (env.AUTH_SIGNIN_RATE_LIMIT_MAX) err("AUTH_SIGNIN_RATE_LIMIT_MAX", "Must not be set in production; only for isolated test profiles.")
  const pool = env.DATABASE_POOL_MAX
  if (pool && !(Number(pool) >= 1 && Number(pool) <= 10))
    warn("DATABASE_POOL_MAX", "Use a small value (1-10) on serverless; each instance opens its own pool.")
  const authPool = env.AUTH_DATABASE_POOL_MAX
  if (authPool && !(Number(authPool) >= 1 && Number(authPool) <= 3))
    warn(
      "AUTH_DATABASE_POOL_MAX",
      "Use 1-3: Better Auth runs few queries per request, and on the session pooler every pooled socket pins a server connection.",
    )
  if (Number(pool || 1) + Number(authPool || 1) > 2)
    warn(
      "DATABASE_POOL_MAX",
      "App + auth pools exceed the 1+1 per-instance budget. On Supavisor session mode, pool_size is a per user+db+mode limit (default 15 on Nano/Small/Medium), client connections have a separate limit, and backend connections also count toward Postgres max_connections; do not treat 15 as a single global client cap for all pools.",
    )
  warn(
    "DATABASE_POOL_MAX",
    "Supavisor session mode: verify the project's actual pool_size and max client connections in Dashboard. pool_size applies per user+db+mode pool (separate app/auth roles => separate pool_size ceilings when same DB+mode). Keep per-instance pool max small and set a Vercel project-level instance limit; total backend connections = sum across pools + other clients and must stay below Postgres max_connections.",
  )

  // Authentication --------------------------------------------------------------------------------------------------
  const secret = env.BETTER_AUTH_SECRET
  if (!secret) err("BETTER_AUTH_SECRET", "Missing.")
  else if (secret.length < 32 || PLACEHOLDER.test(secret) || /not-used-in-production|test-secret/i.test(secret))
    err("BETTER_AUTH_SECRET", "Too short (min 32 characters), a placeholder, or a test value. Generate one with: openssl rand -base64 32")
  const base = parseUrl(env.BETTER_AUTH_URL)
  if (!env.BETTER_AUTH_URL || !base) err("BETTER_AUTH_URL", "Missing or invalid. Use the public https:// address.")
  else {
    if (base.protocol !== "https:") err("BETTER_AUTH_URL", "Must start with https:// (Secure cookies).")
    if (/^(localhost|127\.0\.0\.1)$/.test(base.hostname)) err("BETTER_AUTH_URL", "Points at localhost.")
    if (base.pathname !== "/") warn("BETTER_AUTH_URL", "Should be the site root, without a path.")
  }
  if (env.SETUP_TOKEN) err("SETUP_TOKEN", "Must be removed once the first administrator exists (keeps /setup closed).")
  // P9.2 / A-05: non-empty platform-admin allowlist in production; do not fall back to any role=admin.
  if (
    !env.PLATFORM_ADMIN_EMAILS ||
    env.PLATFORM_ADMIN_EMAILS.split(",")
      .map((e) => e.trim())
      .filter(Boolean).length === 0
  )
    err(
      "PLATFORM_ADMIN_EMAILS",
      "Required in production: comma-separated allowlist of platform-admin email addresses (non-empty); database still independently verifies platform_admins membership.",
    )
  // P9-SEC-GCM hardening: dedicated integration-secret encryption key; no silent fallback in production.
  if (
    !env.INTEGRATIONS_ENCRYPTION_KEY ||
    env.INTEGRATIONS_ENCRYPTION_KEY.trim().length < 32 ||
    PLACEHOLDER.test(env.INTEGRATIONS_ENCRYPTION_KEY)
  )
    err(
      "INTEGRATIONS_ENCRYPTION_KEY",
      "Required in production for AES-256-GCM integration-secret encryption (>=32 chars, not a placeholder); key-separated from BETTER_AUTH_SECRET.",
    )
  if (env.AUTH_COOKIE_PREFIX && /[^a-z0-9_-]/i.test(env.AUTH_COOKIE_PREFIX)) err("AUTH_COOKIE_PREFIX", "Use only letters, digits, - and _.")

  // Storage ---------------------------------------------------------------------------------------------------------
  if (env.STORAGE_DRIVER !== "supabase") err("STORAGE_DRIVER", "Must be supabase on Vercel (local disk is read-only and not shared).")
  else {
    const su = parseUrl(env.SUPABASE_URL)
    if (!su || su.protocol !== "https:") err("SUPABASE_URL", "Missing or not https://<project-ref>.supabase.co.")
    if (!env.SUPABASE_SERVICE_ROLE_KEY) err("SUPABASE_SERVICE_ROLE_KEY", "Missing (server-only secret).")
    if (!env.SUPABASE_STORAGE_BUCKET) warn("SUPABASE_STORAGE_BUCKET", "Not set: the code defaults to mis-imports. Set it explicitly.")
  }
  if (env.STORAGE_LOCAL_DIR) warn("STORAGE_LOCAL_DIR", "Ignored with STORAGE_DRIVER=supabase; remove it.")
  for (const k of Object.keys(env))
    if (/^NEXT_PUBLIC_/.test(k) && /SECRET|SERVICE_ROLE|PASSWORD|TOKEN|DATABASE|KEY/i.test(k))
      err(k, "A NEXT_PUBLIC_ variable is sent to every browser. Never put secrets in it.")

  // Things that must not exist in production ------------------------------------------------------------------------
  for (const k of [
    "MIS_ENVIRONMENT",
    "DEMO_DATABASE_URL",
    "DEMO_BETTER_AUTH_URL",
    "DEMO_ADMIN_PASSWORD",
    "ADMIN_PASSWORD",
    "E2E_BASE_URL",
    "E2E_SETUP_TOKEN",
    "E2E_ALLOW_HTTP_CREATE_USER",
    "E2E_CHANNEL",
    "E2E_REUSE",
    "TEST_DATABASE_URL",
    "TEST_DATABASE_APP_URL",
    "TEST_DATABASE_AUTH_URL",
    "TEST_DATABASE_ALLOW_REMOTE",
    "NEXT_DIST_DIR",
    "MIGRATIONS_DIR",
    "OPENROUTER_RETRY_DELAY_MS",
    "LOCAL_BACKUP_ENABLED",
    "BACKUP_DATABASE_URL",
    "BACKUP_ENCRYPTION_PASSPHRASE",
  ])
    if (env[k]) err(k, "Test/demo/development variable: must not be set in production.")

  // Deployment profile --------------------------------------------------------------------------------------------
  // "recruitment" switches ONE deployment to the focused client MIS; anything else (or unset) is the full application.
  const profile = env.MEPTOR_CLIENT_PROFILE?.trim()
  if (profile && profile.toLowerCase() !== "recruitment")
    warn(
      "MEPTOR_CLIENT_PROFILE",
      'Unknown value: the app silently runs as the full application. Use exactly "recruitment" for the client deployment, or leave it unset.',
    )
  else if (profile)
    warn(
      "MEPTOR_CLIENT_PROFILE",
      "recruitment: this deployment will hide Business Development, quotations, work orders, invoices, payments and the AI assistant. Set it on the client deployment only, never on the original Meptor application.",
    )

  // AI assistant (optional) -----------------------------------------------------------------------------------------
  if (!env.OPENROUTER_API_KEY)
    warn("OPENROUTER_API_KEY", "Not set: the assistant answers from MIS data without AI wording (this is allowed).")
  else {
    if (!env.OPENROUTER_MODEL) warn("OPENROUTER_MODEL", "Not set: the assistant will not call the AI service.")
    if (env.OPENROUTER_ALLOW_PAID_MODELS === "true") warn("OPENROUTER_ALLOW_PAID_MODELS", "Paid models are allowed: this can cost money.")
    if (env.OPENROUTER_BASE_URL && !/^https:\/\//.test(env.OPENROUTER_BASE_URL)) err("OPENROUTER_BASE_URL", "Must be https:// (or unset).")
  }
  return out
}
