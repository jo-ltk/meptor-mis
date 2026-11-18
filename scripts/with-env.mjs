// Runs a command with an environment profile applied on top of .env.local.
//   node scripts/with-env.mjs demo|e2e <command…>
// The "demo" profile points at a SEPARATE database and upload folder, so demo data can never mix
// with the live/development database.
import { spawn } from "node:child_process"
import fs from "node:fs"

const [profile, ...cmd] = process.argv.slice(2)
const env = { ...process.env }

if (fs.existsSync(".env.local")) {
  for (const line of fs.readFileSync(".env.local", "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
  }
}

if (profile === "demo") {
  env.MIS_ENVIRONMENT = "demo"
  env.DATABASE_URL = env.DEMO_DATABASE_URL || "pglite:./.data/pglite-demo"
  env.STORAGE_DRIVER = "local"
  env.STORAGE_LOCAL_DIR = ".data/uploads-demo"
  env.NEXT_DIST_DIR = ".next-demo"
  env.AUTH_COOKIE_PREFIX = "mis-demo"
  env.BETTER_AUTH_URL = env.DEMO_BETTER_AUTH_URL || "http://localhost:3001"
} else if (profile === "e2e") {
  // Throw-away database for browser tests – recreated on every run.
  fs.rmSync(".data/pglite-e2e", { recursive: true, force: true })
  fs.rmSync(".data/uploads-e2e", { recursive: true, force: true })
  env.MIS_ENVIRONMENT = "e2e"
  env.DATABASE_URL = "pglite:./.data/pglite-e2e"
  env.STORAGE_DRIVER = "local"
  env.STORAGE_LOCAL_DIR = ".data/uploads-e2e"
  env.NEXT_DIST_DIR = ".next-e2e"
  env.AUTH_COOKIE_PREFIX = "mis-e2e"
  env.BETTER_AUTH_URL = "http://localhost:3002"
  env.SETUP_TOKEN = "e2e-setup-token-not-secret"
  // Browser tests never call the external AI service: the assistant runs in its data-only mode.
  env.OPENROUTER_API_KEY = ""
} else {
  console.error(`Unknown profile "${profile}"`)
  process.exit(1)
}

const child = spawn(cmd.join(" "), { stdio: "inherit", shell: true, env })
child.on("exit", (code) => process.exit(code ?? 0))
