/**
 * Better Auth configuration.
 *  - Email + password only, public sign-up DISABLED. Users are created by an administrator
 *    (Administration → User Management) or by the one-time /setup page.
 *  - Admin plugin provides roles (admin / manager / viewer), user listing, role changes, banning.
 *  - Sessions are stored in PostgreSQL (session table).
 */
import { betterAuth } from "better-auth"
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { nextCookies } from "better-auth/next-js"
import { admin, twoFactor } from "better-auth/plugins"
import { createAccessControl } from "better-auth/plugins/access"
import { adminAc, defaultStatements } from "better-auth/plugins/admin/access"
import { getAuthDb } from "@/db"
import * as schema from "@/db/schema"
import { AdminGuardError, assertAdminCallAllowed } from "@/lib/admin-tenant-guard"
import { sendPasswordResetEmail } from "@/lib/email"
import { resolveActiveOrganisation } from "@/lib/organisation-context"

export const ac = createAccessControl(defaultStatements)
export const authRoles = {
  admin: ac.newRole({ ...adminAc.statements }),
  manager: ac.newRole({ user: [], session: [] }),
  employee: ac.newRole({ user: [], session: [] }),
  viewer: ac.newRole({ user: [], session: [] }),
}

const isLocalHost = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]"

/** Sign-in attempts per minute per address; isolated e2e profiles raise it so suites are not throttled. */
function signInRateLimitMax(): number {
  const n = Number(process.env.AUTH_SIGNIN_RATE_LIMIT_MAX)
  return Number.isInteger(n) && n > 0 ? n : 5
}

/**
 * Production must be served over HTTPS so the session cookie can be Secure (cookie name gets the "__Secure-" prefix).
 * Refuse to start with an http:// BETTER_AUTH_URL anywhere except localhost (e.g. `next start` on a laptop).
 */
export function assertSecureBaseUrl(env: Record<string, string | undefined> = process.env) {
  if (env.NODE_ENV !== "production" || env.NEXT_PHASE === "phase-production-build") return
  const raw = env.BETTER_AUTH_URL
  if (!raw) throw new Error("BETTER_AUTH_URL is required in production (the public https:// address of the site).")
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error("BETTER_AUTH_URL is not a valid URL.")
  }
  if (url.protocol !== "https:" && !isLocalHost(url.hostname)) throw new Error("BETTER_AUTH_URL must start with https:// in production, otherwise session cookies cannot be Secure.")
}

/**
 * Better Auth logs failed database queries together with their parameters. For the session lookup that parameter is the
 * session token, so raw logs would leak live credentials into the hosting provider's log store. Only the level, the
 * message without its parameter list, and an error code/name are written.
 */
export function sanitizeAuthLog(message: unknown, args: unknown[] = []): string {
  const clean = (v: string) => v
    .replace(/params:[\s\S]*$/i, "params: [redacted]")
    .replace(/[A-Za-z0-9_-]{24,}/g, "[redacted]")
    .slice(0, 500)
  const extra = args.map((a) => {
    if (a && typeof a === "object") {
      const e = a as { name?: unknown; code?: unknown; cause?: { code?: unknown } }
      const code = e.code ?? e.cause?.code
      return [typeof e.name === "string" ? e.name : "", code ? `code=${String(code)}` : ""].filter(Boolean).join(" ")
    }
    return ""
  }).filter(Boolean)
  return [clean(String(message ?? "")), ...extra].join(" | ")
}

function createAuth() {
  assertSecureBaseUrl()
  const secureCookies = (process.env.BETTER_AUTH_URL ?? "").startsWith("https://")
  return betterAuth({
    appName: "Meptor MIS",
    logger: {
      level: process.env.NODE_ENV === "production" ? "warn" : "info",
      log: (level, message, ...args) => {
        const line = `[auth] ${sanitizeAuthLog(message, args)}`
        if (level === "error") console.error(line)
        else if (level === "warn") console.warn(line)
        else console.info(line)
      },
    },
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
    database: drizzleAdapter(getAuthDb(), {
      provider: "pg",
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification, rateLimit: schema.rateLimit, twoFactor: schema.twoFactor },
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      autoSignIn: false,
      resetPasswordTokenExpiresIn: 60 * 60, // 1 hour
      sendResetPassword: async ({ user, url }) => {
        await sendPasswordResetEmail(user.email, url)
      },
    },
    advanced: {
      cookiePrefix: process.env.AUTH_COOKIE_PREFIX || "mis",
      // Explicit, not guessed: https => Secure + "__Secure-" cookie name. HttpOnly and SameSite=Lax are Better Auth defaults.
      useSecureCookies: secureCookies,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure: secureCookies },
      // Vercel puts the real client address in these headers (the platform overwrites any value a visitor sends).
      ipAddress: { ipAddressHeaders: ["x-vercel-forwarded-for", "x-forwarded-for"] },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh daily
    },
    // Counters live in the database (rate_limit table, auth role only): serverless instances do not share memory.
    rateLimit: {
      enabled: process.env.NODE_ENV === "production",
      storage: "database",
      window: 60,
      max: 100,
      customRules: {
        // password guessing: 5 attempts per minute per address. Isolated test profiles raise this via env.
        "/sign-in/email": { window: 60, max: signInRateLimitMax() },
        "/request-password-reset": { window: 300, max: 3 },
        "/reset-password": { window: 300, max: 5 },
      },
    },
    hooks: {
      // Tenant boundary for the admin plugin (see src/lib/admin-tenant-guard.ts): it authorises by global role only.
      before: createAuthMiddleware(async (ctx) => {
        if (!ctx.path.startsWith("/admin/")) return
        let callerId: string | null = null
        let orgId: string | null = null
        if (ctx.path !== "/admin/create-user" && ctx.path !== "/admin/stop-impersonating" && ctx.path !== "/admin/has-permission") {
          const current = await getSessionFromCtx(ctx).catch(() => null)
          callerId = current?.user?.id ?? null
          if (callerId) {
            const stored = (current?.session as { activeOrganisationId?: string | null } | undefined)?.activeOrganisationId ?? null
            orgId = (await resolveActiveOrganisation(callerId, stored))?.organisationId ?? null
          }
        }
        try {
          await assertAdminCallAllowed({ path: ctx.path, body: ctx.body, query: ctx.query, callerId, callerActiveOrganisationId: orgId, viaHttp: Boolean(ctx.request) })
        } catch (e) {
          if (e instanceof AdminGuardError) throw new APIError(e.status === 401 ? "UNAUTHORIZED" : e.status === 400 ? "BAD_REQUEST" : "FORBIDDEN", { message: e.message })
          throw e
        }
      }),
    },
    plugins: [
      admin({
        ac,
        roles: authRoles,
        defaultRole: "viewer",
        adminRoles: ["admin"],
      }),
      twoFactor({ issuer: "Meptor MIS", twoFactorTable: "twoFactor", accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 900 } }),
      nextCookies(),
    ],
  })
}

type Auth = ReturnType<typeof createAuth>
const g = globalThis as unknown as { __misAuth?: Auth }

/** Lazily created so that importing this module never opens the database at build time. */
export function getAuth(): Auth {
  if (!g.__misAuth) g.__misAuth = createAuth()
  return g.__misAuth
}
