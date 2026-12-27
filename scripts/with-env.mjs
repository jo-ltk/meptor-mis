// Runs a command with an isolated environment profile. Only the demo profile reads .env.local.
//   node scripts/with-env.mjs demo|e2e <command…>
// The "demo" profile points at a SEPARATE database and upload folder, so demo data can never mix
// with the live/development database.
import { spawn } from "node:child_process"
import fs from "node:fs"

const [profile, ...cmd] = process.argv.slice(2)
const env = { ...process.env }

if (profile === "demo" && fs.existsSync(".env.local")) {
  for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
  }
}

if (profile === "demo") {
  env.MIS_ENVIRONMENT = "demo"
  env.DATABASE_URL = env.DEMO_DATABASE_URL || "pglite:./.data/pglite-demo"
  // .env.local may name the real database for these. Empty = the demo database above; sign-in must not write anywhere else.
  env.AUTH_DATABASE_URL = env.DEMO_AUTH_DATABASE_URL || ""
  env.WEBHOOK_DATABASE_URL = ""
  env.DATABASE_MIGRATION_URL = ""
  env.STORAGE_DRIVER = "local"
  env.STORAGE_LOCAL_DIR = ".data/uploads-demo"
  env.NEXT_DIST_DIR = ".next-demo"
  env.AUTH_COOKIE_PREFIX = "mis-demo"
  env.BETTER_AUTH_URL = env.DEMO_BETTER_AUTH_URL || "http://localhost:3001"
  // Local demo database only: fall back to the same throw-away identity key as the e2e/pg profiles (never production).
  env.DATABASE_IDENTITY_HMAC_KEY ||= "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"
  env.DATABASE_IDENTITY_KEY_ID ||= "v1"
} else if (profile === "e2e") {
  // Throw-away database for browser tests – recreated on every run.
  const dataRoot = process.env.MIS_E2E_DATA_ROOT || ".data"
  const databasePath = `${dataRoot}/pglite-e2e`
  const uploadPath = `${dataRoot}/uploads-e2e`
  fs.rmSync(databasePath, { recursive: true, force: true })
  fs.rmSync(uploadPath, { recursive: true, force: true })
  env.MIS_ENVIRONMENT = "e2e"
  env.DATABASE_URL = `pglite:./${databasePath.replace(/^[.][/\\]/, "")}`
  env.STORAGE_DRIVER = "local"
  env.STORAGE_LOCAL_DIR = uploadPath
  env.NEXT_DIST_DIR = process.env.MIS_E2E_DIST_DIR || ".next-e2e"
  env.AUTH_COOKIE_PREFIX = "mis-e2e"
  env.BETTER_AUTH_URL = env.E2E_BASE_URL || "http://localhost:3004"
  env.BETTER_AUTH_SECRET = "e2e-test-only-secret-not-used-in-production-0123456789"
  env.DATABASE_IDENTITY_HMAC_KEY = "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"
  env.DATABASE_IDENTITY_KEY_ID = "v1"
  env.SETUP_TOKEN = "e2e-setup-token-not-secret"
  // Browser tests never call the external AI service: the assistant runs in its data-only mode.
  env.GROQ_API_KEY = ""
  env.OPENROUTER_API_KEY = ""
} else if (profile === "pg") {
  // Real PostgreSQL with the restricted roles, on the disposable database meptor_mis_test ONLY.
  // URLs may be passed explicitly for an isolated local cluster, otherwise read from .env.test.local.
  const testDbKeys = ["TEST_DATABASE_URL", "TEST_DATABASE_APP_URL", "TEST_DATABASE_AUTH_URL", "TEST_DATABASE_WEBHOOK_URL"]
  const tf = Object.fromEntries(testDbKeys.filter((k) => env[k]).map((k) => [k, env[k]]))
  if (fs.existsSync(".env.test.local")) {
    for (const line of fs.readFileSync(".env.test.local", "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*(TEST_DATABASE_URL|TEST_DATABASE_APP_URL|TEST_DATABASE_AUTH_URL|TEST_DATABASE_WEBHOOK_URL)\s*=\s*(.*?)\s*$/)
      if (m && tf[m[1]] === undefined) tf[m[1]] = m[2].replace(/^["']|["']$/g, "")
    }
  }
  const want = {
    DATABASE_URL: ["TEST_DATABASE_APP_URL", "meptor_app"],
    AUTH_DATABASE_URL: ["TEST_DATABASE_AUTH_URL", "meptor_auth"],
    DATABASE_MIGRATION_URL: ["TEST_DATABASE_URL", "meptor_migrator"],
  }
  for (const [k, [src, role]] of Object.entries(want)) {
    const u = tf[src] && new URL(tf[src])
    if (
      !u ||
      decodeURIComponent(u.username) !== role ||
      decodeURIComponent(u.pathname.slice(1)) !== "meptor_mis_test" ||
      !["localhost", "127.0.0.1"].includes(u.hostname)
    ) {
      console.error(`Refusing to start: ${src} must be a localhost URL for role ${role} on database meptor_mis_test.`)
      process.exit(1)
    }
    env[k] = tf[src]
  }
  if (tf.TEST_DATABASE_WEBHOOK_URL) {
    const u = new URL(tf.TEST_DATABASE_WEBHOOK_URL)
    if (
      decodeURIComponent(u.username) !== "meptor_webhook" ||
      decodeURIComponent(u.pathname.slice(1)) !== "meptor_mis_test" ||
      !["localhost", "127.0.0.1"].includes(u.hostname)
    ) {
      console.error(
        "Refusing to start: TEST_DATABASE_WEBHOOK_URL must be a localhost URL for role meptor_webhook on database meptor_mis_test.",
      )
      process.exit(1)
    }
    env.WEBHOOK_DATABASE_URL = tf.TEST_DATABASE_WEBHOOK_URL
  }
  env.MIS_ENVIRONMENT = "pg"
  env.STORAGE_DRIVER = "local"
  const pgStorageDir = process.env.MIS_PG_STORAGE_DIR || ".data/uploads-pg"
  fs.rmSync(pgStorageDir, { recursive: true, force: true })
  env.STORAGE_LOCAL_DIR = pgStorageDir
  env.NEXT_DIST_DIR = process.env.MIS_PG_DIST_DIR || ".next-pg"
  env.AUTH_COOKIE_PREFIX = "mis-pg"
  env.BETTER_AUTH_URL = env.E2E_BASE_URL || "http://127.0.0.1:3003"
  env.BETTER_AUTH_SECRET = "pg-browser-test-secret-not-used-in-production-0123456789"
  env.DATABASE_IDENTITY_HMAC_KEY = "79c6625a68e0230944f4e2d95eed936a7579091d66ee67cb66923e398baf09c1"
  env.DATABASE_IDENTITY_KEY_ID = "v1"
  env.SETUP_TOKEN = "pg-setup-token-not-secret"
  env.AUTO_MIGRATE = "false"
  env.GROQ_API_KEY = ""
  env.OPENROUTER_API_KEY = ""
  // The browser suite signs in dozens of times; production-mode rate limiting (5/min) would throttle it.
  env.AUTH_SIGNIN_RATE_LIMIT_MAX = "1000"
} else {
  console.error(`Unknown profile "${profile}"`)
  process.exit(1)
}

// Isolated profiles must never inherit production settings. `next start` / `next build` load .env.production.local
// (pulled from Vercel) for every variable that is still UNDEFINED, so pin the production-only ones to empty strings.
// Next.js never overrides a variable that is already set, even to "".
if (profile === "pg" || profile === "e2e") {
  for (const k of [
    "VERCEL",
    "VERCEL_ENV",
    "VERCEL_URL",
    "VERCEL_TARGET_ENV",
    "VERCEL_OIDC_TOKEN",
    "SUPABASE_URL",
    "SUPABASE_SERVICE_ROLE_KEY",
    "SUPABASE_STORAGE_BUCKET",
    "RESEND_API_KEY",
    "MAIL_FROM",
    "DATABASE_POOL_MAX",
    "AUTH_DATABASE_POOL_MAX",
    "WEBHOOK_DATABASE_POOL_MAX",
    "DATABASE_PREPARE",
    "OPENROUTER_MODEL",
    "OPENROUTER_FALLBACK_MODELS",
    "OPENROUTER_BASE_URL",
    "NEXT_PUBLIC_SENTRY_DSN",
    "GOOGLE_CLIENT_ID",
    "GOOGLE_CLIENT_SECRET",
    "NEXT_PUBLIC_GOOGLE_SIGNIN",
  ])
    if (env[k] === undefined) env[k] = ""
  // Never send local test/development errors to the configured Sentry project.
  env.NEXT_PUBLIC_SENTRY_DSN = ""
  if (profile === "e2e") env.AUTH_DATABASE_URL ??= ""
}

const child = spawn(cmd.join(" "), { stdio: "inherit", shell: true, env })
child.on("exit", (code) => process.exit(code ?? 0))
