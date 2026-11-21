/**
 * Better Auth configuration.
 *  - Email + password only, public sign-up DISABLED. Users are created by an administrator
 *    (Administration → User Management) or by the one-time /setup page.
 *  - Admin plugin provides roles (admin / manager / viewer), user listing, role changes, banning.
 *  - Sessions are stored in PostgreSQL (session table).
 */
import { betterAuth } from "better-auth"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { nextCookies } from "better-auth/next-js"
import { admin } from "better-auth/plugins"
import { createAccessControl } from "better-auth/plugins/access"
import { adminAc, defaultStatements } from "better-auth/plugins/admin/access"
import { getAuthDb } from "@/db"
import * as schema from "@/db/schema"
import { sendPasswordResetEmail } from "@/lib/email"

export const ac = createAccessControl(defaultStatements)
export const authRoles = {
  admin: ac.newRole({ ...adminAc.statements }),
  manager: ac.newRole({ user: [], session: [] }),
  employee: ac.newRole({ user: [], session: [] }),
  viewer: ac.newRole({ user: [], session: [] }),
}

const isLocalHost = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]"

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

function createAuth() {
  assertSecureBaseUrl()
  const secureCookies = (process.env.BETTER_AUTH_URL ?? "").startsWith("https://")
  return betterAuth({
    appName: "Meptor MIS",
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
    database: drizzleAdapter(getAuthDb(), {
      provider: "pg",
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification, rateLimit: schema.rateLimit },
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
        "/sign-in/email": { window: 60, max: 5 }, // password guessing: 5 attempts per minute per address
        "/request-password-reset": { window: 300, max: 3 },
        "/reset-password": { window: 300, max: 5 },
      },
    },
    plugins: [
      admin({
        ac,
        roles: authRoles,
        defaultRole: "viewer",
        adminRoles: ["admin"],
      }),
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
