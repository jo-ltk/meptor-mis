/**
 * Checks the environment when the server starts and when Vercel builds (instrumentation.ts, next.config.ts). Messages name the variable and
 * never its value. `pnpm env:check` is the longer list for a file you are about to give to Vercel.
 */
// Relative, because next.config.ts loads this file too.
import { auditProductionEnv } from "../lib/release/production-env"

type Env = Record<string, string | undefined>
export type EnvProblem = { name: string; problem: string }

const DATABASE_URLS = ["DATABASE_URL", "AUTH_DATABASE_URL", "WEBHOOK_DATABASE_URL", "DATABASE_MIGRATION_URL"]
const WEB_URLS = ["BETTER_AUTH_URL", "NEXT_PUBLIC_APP_URL", "SUPABASE_URL", "OPENROUTER_BASE_URL", "NEXT_PUBLIC_SENTRY_DSN"]
/** Nobody can sign in without these, so a missing one is better found here than by the first visitor. */
const REQUIRED = ["DATABASE_URL", "AUTH_DATABASE_URL", "DATABASE_IDENTITY_HMAC_KEY", "BETTER_AUTH_SECRET", "BETTER_AUTH_URL"]
const TEST_PROFILES = ["demo", "e2e", "pg"]

const hostOf = (value: string | undefined) => (value && URL.canParse(value) ? new URL(value).hostname : null)
const isLocal = (host: string | null) => host === "localhost" || host === "127.0.0.1" || host === "[::1]" || host === "::1"
/** A PGlite folder is on this computer too. */
const isRemoteDatabase = (value: string | undefined) => !!value && !value.startsWith("pglite:") && !isLocal(hostOf(value))

/** The real site: Vercel says so, or another server runs a production build under an address that is not this computer. */
export function isLiveDeployment(env: Env): boolean {
  if (env.VERCEL === "1") return env.VERCEL_ENV === "production"
  return env.NODE_ENV === "production" && !!env.BETTER_AUTH_URL && !isLocal(hostOf(env.BETTER_AUTH_URL))
}

/** `stop`: do not run like this. `look`: runs, but something is missing or wrong. */
export function envProblems(env: Env): { stop: EnvProblem[]; look: EnvProblem[] } {
  const stop: EnvProblem[] = []
  const look: EnvProblem[] = []
  const live = isLiveDeployment(env)

  for (const name of WEB_URLS)
    if (env[name] && !/^https?:$/.test(URL.canParse(env[name]) ? new URL(env[name]).protocol : ""))
      (live && name === "BETTER_AUTH_URL" ? stop : look).push({ name, problem: "is not a full web address (https://…)" })

  if (live) {
    for (const name of REQUIRED) if (!env[name]?.trim()) stop.push({ name, problem: "is missing" })
    if (env.DATABASE_URL?.startsWith("pglite:")) stop.push({ name: "DATABASE_URL", problem: "is a test database on this computer" })
    if (isLocal(hostOf(env.BETTER_AUTH_URL))) stop.push({ name: "BETTER_AUTH_URL", problem: "points at localhost" })
    if (env.MIS_ENVIRONMENT) stop.push({ name: "MIS_ENVIRONMENT", problem: "is only for tests" })
    if (env.E2E_ALLOW_HTTP_CREATE_USER) stop.push({ name: "E2E_ALLOW_HTTP_CREATE_USER", problem: "is only for tests" })
    const named = new Set([...stop, ...look].map((p) => p.name))
    for (const f of auditProductionEnv(env))
      if (f.level === "error" && !named.has(f.name)) {
        named.add(f.name)
        look.push({ name: f.name, problem: "is missing or not right for the live site (pnpm env:check says why)" })
      }
    const own = hostOf(env.NEXT_PUBLIC_APP_URL)
    if (own && own !== hostOf(env.BETTER_AUTH_URL))
      look.push({ name: "NEXT_PUBLIC_APP_URL", problem: "has another address than BETTER_AUTH_URL, which is the one that is used" })
    return { stop, look }
  }

  // A test run must never reach a real database. The demo may have a hosted one of its own, but then all of its addresses are remote.
  const remote = DATABASE_URLS.filter((name) => isRemoteDatabase(env[name]))
  const profile = env.MIS_ENVIRONMENT ?? ""
  if (remote.length && TEST_PROFILES.includes(profile) && (profile !== "demo" || !isRemoteDatabase(env.DATABASE_URL)))
    for (const name of remote) stop.push({ name, problem: `points at a database on the internet, and this is the "${profile}" test profile` })
  else if (remote.length && env.VERCEL !== "1")
    look.push({ name: remote.join(", "), problem: "points at a database on the internet while the app runs on this computer" })
  return { stop, look }
}

/** Logs what needs a look and throws on what must not run. */
export function checkEnv(env: Env): void {
  const { stop, look } = envProblems(env)
  for (const p of look) console.warn(`[env] ${p.name} ${p.problem}.`)
  if (stop.length) throw new Error(`Environment variables to fix: ${stop.map((p) => `${p.name} ${p.problem}`).join("; ")}.`)
}
