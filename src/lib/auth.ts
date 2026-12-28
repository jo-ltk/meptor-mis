/**
 * Better Auth configuration.
 *  - Email + password. Better Auth's own public sign-up endpoint stays DISABLED; public
 *    testing sign-up goes through POST /api/demo/start (demoSignupEnabled, on by default
 *    for now, DEMO_SIGNUP=off closes it), which creates a lowest-role account that then
 *    gets its own isolated demo organisation. Staff users are created by an administrator
 *    (Administration → User Management) or by the one-time /setup page.
 *  - Optional Google sign-in (GOOGLE_CLIENT_ID + GOOGLE_CLIENT_SECRET). It never creates users and never links itself to an
 *    account by matching email: a signed-in user connects Google under Account → Security first. While the login challenge is on, accounts with MFA keep
 *    signing in with password + code (see refuseOAuthSessionForTwoFactorUser); it is off by default (2026-12-19).
 *  - Admin plugin provides roles (admin / manager / viewer), user listing, role changes, banning.
 *  - Sessions are stored in PostgreSQL (session table).
 */
import { betterAuth } from "better-auth"

import { serverEnv } from "@/config/server"
import { demoAccountIdentifier, demoSignupEnabled } from "@/lib/demo/model"
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api"
import { drizzleAdapter } from "better-auth/adapters/drizzle"
import { and, eq, ne } from "drizzle-orm"
import { nextCookies } from "better-auth/next-js"
import { admin, twoFactor } from "better-auth/plugins"
import { createAccessControl } from "better-auth/plugins/access"
import { adminAc, defaultStatements } from "better-auth/plugins/admin/access"
import { currentAuthDb, getAuthDb } from "@/db"
import * as schema from "@/db/schema"
import { AdminGuardError, assertAdminCallAllowed } from "@/lib/admin-tenant-guard"
import { sendPasswordResetEmail } from "@/lib/email"
import { endAllSessionsOf, endPreviewsStartedBy } from "@/lib/end-sessions"
import { resolveActiveOrganisation } from "@/lib/organisation-context"
import { visitorIpHeaders } from "@/lib/hosting"
import { memberPassword } from "@/lib/member-password-auth"
import { rolePreview } from "@/lib/role-preview-auth"
import { clearTemporaryPassword, markTemporaryPassword } from "@/lib/temporary-password"
import { TWO_FACTOR_REQUIRED_MESSAGE, twoFactorLoginChallengeEnabled } from "@/lib/two-factor-enrolment"
import { twoFactorEnrolmentRequired } from "@/lib/two-factor-enrolment-server"

export const ac = createAccessControl(defaultStatements)
export const authRoles = {
  admin: ac.newRole({ ...adminAc.statements }),
  manager: ac.newRole({ user: [], session: [] }),
  employee: ac.newRole({ user: [], session: [] }),
  recruiter: ac.newRole({ user: [], session: [] }),
  viewer: ac.newRole({ user: [], session: [] }),
}

const isLocalHost = (host: string) => host === "localhost" || host === "127.0.0.1" || host === "[::1]"

/** Sign-in attempts per minute per address; isolated e2e profiles raise it so suites are not throttled. */
function signInRateLimitMax(): number {
  const n = Number(serverEnv.AUTH_SIGNIN_RATE_LIMIT_MAX)
  return Number.isInteger(n) && n > 0 ? n : 5
}

/**
 * Production must be served over HTTPS so the session cookie can be Secure (cookie name gets the "__Secure-" prefix).
 * Refuse to start with an http:// BETTER_AUTH_URL anywhere except localhost (e.g. `next start` on a laptop).
 */
export function assertSecureBaseUrl(env: Record<string, string | undefined> = serverEnv) {
  if (env.NODE_ENV !== "production" || env.NEXT_PHASE === "phase-production-build") return
  const raw = env.BETTER_AUTH_URL
  if (!raw) throw new Error("BETTER_AUTH_URL is required in production (the public https:// address of the site).")
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error("BETTER_AUTH_URL is not a valid URL.")
  }
  if (url.protocol !== "https:" && !isLocalHost(url.hostname))
    throw new Error("BETTER_AUTH_URL must start with https:// in production, otherwise session cookies cannot be Secure.")
}

/**
 * Better Auth logs failed database queries together with their parameters. For the session lookup that parameter is the
 * session token, so raw logs would leak live credentials into the hosting provider's log store. Only the level, the
 * message without its parameter list, and an error code/name are written.
 */
export function sanitizeAuthLog(message: unknown, args: unknown[] = []): string {
  const clean = (v: string) =>
    v
      .replace(/params:[\s\S]*$/i, "params: [redacted]")
      .replace(/[A-Za-z0-9_-]{24,}/g, "[redacted]")
      .slice(0, 500)
  const extra = args
    .map((a) => {
      if (a && typeof a === "object") {
        const e = a as { name?: unknown; code?: unknown; cause?: { code?: unknown } }
        const code = e.code ?? e.cause?.code
        return [typeof e.name === "string" ? e.name : "", code ? `code=${String(code)}` : ""].filter(Boolean).join(" ")
      }
      return ""
    })
    .filter(Boolean)
  return [clean(String(message ?? "")), ...extra].join(" | ")
}

/** Google provider settings, or undefined when Google sign-in is not configured. Server-only secrets; never NEXT_PUBLIC_. */
export function googleProviderConfig(env: Record<string, string | undefined> = serverEnv) {
  const clientId = env.GOOGLE_CLIENT_ID?.trim()
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim()
  if (!clientId || !clientSecret) return undefined
  // An unknown Google account is refused (no public sign-up), except an explicit sign-up from the free-demo page (requestSignUp) while
  // demo sign-up is on; plain "Continue with Google" on the login page never creates an account. prompt: pick the right Google account.
  return {
    google: {
      clientId,
      clientSecret,
      disableImplicitSignUp: true,
      disableSignUp: !demoSignupEnabled(env),
      prompt: "select_account" as const,
    },
  }
}

export const isGoogleSignInConfigured = (env: Record<string, string | undefined> = serverEnv) => !!googleProviderConfig(env)

/** Error code put on /login?error=… when an MFA account tries an OAuth sign-in. */
export const OAUTH_TWO_FACTOR_REQUIRED = "two_factor_required"

/** Endpoints that create a session from an external identity provider instead of the password + second-factor flow. */
export function isOAuthSessionPath(path: string | undefined | null): boolean {
  if (!path) return false
  return path.startsWith("/callback/") || path.startsWith("/oauth2/") || path === "/sign-in/social" || path === "/one-tap/callback"
}

/**
 * A Google sign-up can only come from the free-demo page (see googleProviderConfig), so an account created by an OAuth callback is a
 * demo account: give it the same server-side marker createDemoAccount writes. Admin-created and e-mail demo accounts are not touched.
 */
export async function markOAuthSignUpAsDemo(
  user: { id: string },
  ctx:
    | {
        path?: string
        context: {
          internalAdapter: { createVerificationValue(v: { identifier: string; value: string; expiresAt: Date }): Promise<unknown> }
        }
      }
    | null
    | undefined,
): Promise<void> {
  if (!ctx || !isOAuthSessionPath(ctx.path)) return
  await ctx.context.internalAdapter.createVerificationValue({
    identifier: demoAccountIdentifier(user.id),
    value: "demo",
    expiresAt: new Date(Date.now() + 10 * 365 * 24 * 60 * 60 * 1000),
  })
}

type SessionHookContext = { path?: string; context: { internalAdapter: { findUserById(id: string): Promise<unknown> } } } | null | undefined

/**
 * Better Auth's two-factor plugin only guards the password sign-in endpoints; a Google sign-in would create a session without the
 * authenticator code. Refuse such sessions for accounts that turned MFA on (they sign in with password + code as before).
 */
export async function refuseOAuthSessionForTwoFactorUser(
  session: { userId: string },
  ctx: SessionHookContext,
  env: Record<string, string | undefined> = serverEnv,
): Promise<void> {
  // Login challenge off (owner, 2026-12-19): no account is asked for a code, Google included.
  if (!twoFactorLoginChallengeEnabled(env)) return
  if (!ctx || !isOAuthSessionPath(ctx.path)) return
  const user = (await ctx.context.internalAdapter.findUserById(session.userId)) as { twoFactorEnabled?: boolean | null } | null
  if (user?.twoFactorEnabled) {
    throw new APIError("FORBIDDEN", {
      code: OAUTH_TWO_FACTOR_REQUIRED,
      message: "This account uses two-step verification. Sign in with your email and password.",
    })
  }
}

function createAuth() {
  assertSecureBaseUrl()
  const secureCookies = (serverEnv.BETTER_AUTH_URL ?? "").startsWith("https://")
  return betterAuth({
    appName: "Meptor MIS",
    logger: {
      level: serverEnv.NODE_ENV === "production" ? "warn" : "info",
      log: (level, message, ...args) => {
        const line = `[auth] ${sanitizeAuthLog(message, args)}`
        if (level === "error") console.error(line)
        else if (level === "warn") console.warn(line)
        else console.info(line)
      },
    },
    secret: serverEnv.BETTER_AUTH_SECRET,
    baseURL: serverEnv.BETTER_AUTH_URL,
    database: drizzleAdapter(currentAuthDb(), {
      provider: "pg",
      schema: {
        user: schema.user,
        session: schema.session,
        account: schema.account,
        verification: schema.verification,
        rateLimit: schema.rateLimit,
        twoFactor: schema.twoFactor,
      },
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      // Explicit: sign-in never waits on an email-verification link, so broken outbound
      // email cannot lock out demo/test (or staff) accounts. No verification email is sent.
      requireEmailVerification: false,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      autoSignIn: false,
      resetPasswordTokenExpiresIn: 60 * 60, // 1 hour
      // Whoever had the old password must not stay signed in with it.
      revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user }) => {
        await endPreviewsStartedBy(user.id)
        await clearTemporaryPassword(user.id)
      },
      sendResetPassword: async ({ user, url }) => {
        await sendPasswordResetEmail(user.email, url)
      },
    },
    advanced: {
      cookiePrefix: serverEnv.AUTH_COOKIE_PREFIX || "mis",
      // A session comes with its user in one query (every page and API call), see the relations in db/schema.ts.
      database: { joins: true },
      // Explicit, not guessed: https => Secure + "__Secure-" cookie name. HttpOnly and SameSite=Lax are Better Auth defaults.
      useSecureCookies: secureCookies,
      defaultCookieAttributes: { httpOnly: true, sameSite: "lax", secure: secureCookies },
      ipAddress: { ipAddressHeaders: visitorIpHeaders(serverEnv) },
    },
    socialProviders: googleProviderConfig(),
    account: {
      accountLinking: {
        enabled: true,
        // No linking by matching email at sign-in: admin-created emails are not verified, so only an explicit link made by the
        // signed-in user (Account → Security) connects Google. The Google email must equal the account email and be verified by Google.
        disableImplicitLinking: true,
        allowDifferentEmails: false,
        trustedProviders: [],
      },
    },
    databaseHooks: {
      session: { create: { before: refuseOAuthSessionForTwoFactorUser } },
      user: { create: { after: markOAuthSignUpAsDemo } },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh daily
      // Better Auth only returns DECLARED session columns. Without this, session.activeOrganisationId was always undefined, so every
      // organisation switch "succeeded" but the next request fell back to the user's default organisation. Server-written only.
      additionalFields: {
        activeOrganisationId: { type: "string", required: false, input: false, fieldName: "activeOrganisationId" },
      },
    },
    // Counters live in the database (rate_limit table, auth role only): serverless instances do not share memory.
    rateLimit: {
      enabled: serverEnv.NODE_ENV === "production",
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
        // Server-only endpoints (role-preview-auth.ts) have no path.
        if (!ctx.path?.startsWith("/admin/")) return
        let callerId: string | null = null
        let orgId: string | null = null
        let caller: {
          id: string
          orgRole: string | null
          activeOrganisationId: string | null
          twoFactorEnabled: boolean
          impersonatedBy: string | null
        } | null = null
        if (ctx.path !== "/admin/create-user" && ctx.path !== "/admin/stop-impersonating" && ctx.path !== "/admin/has-permission") {
          const current = await getSessionFromCtx(ctx).catch(() => null)
          callerId = current?.user?.id ?? null
          if (callerId) {
            const sess = current?.session as { activeOrganisationId?: string | null; impersonatedBy?: string | null } | undefined
            const membership = await resolveActiveOrganisation(callerId, sess?.activeOrganisationId ?? null)
            orgId = membership?.organisationId ?? null
            caller = {
              id: callerId,
              orgRole: membership?.role ?? null,
              activeOrganisationId: orgId,
              twoFactorEnabled: (current?.user as { twoFactorEnabled?: boolean } | undefined)?.twoFactorEnabled === true,
              impersonatedBy: sess?.impersonatedBy ?? null,
            }
          }
        }
        try {
          await assertAdminCallAllowed({
            path: ctx.path,
            body: ctx.body,
            query: ctx.query,
            callerId,
            callerActiveOrganisationId: orgId,
            callerOrgRole: caller?.orgRole ?? null,
            viaHttp: Boolean(ctx.request),
          })
        } catch (e) {
          if (e instanceof AdminGuardError)
            throw new APIError(e.status === 401 ? "UNAUTHORIZED" : e.status === 400 ? "BAD_REQUEST" : "FORBIDDEN", { message: e.message })
          throw e
        }
        // Forced owner/admin two-step enrolment also covers the admin plugin over HTTP (set-user-password,
        // ban, impersonate, ...), so it cannot bypass the dashboard gate. Server-side calls are already
        // gated by requirePermission at their call site; stop-impersonating above is never gated.
        if (ctx.request && caller && (await twoFactorEnrolmentRequired(caller))) {
          throw new APIError("FORBIDDEN", { message: TWO_FACTOR_REQUIRED_MESSAGE })
        }
      }),
      // Every other way a password changes ends the sessions opened with the old one as well (see also member-password-auth.ts).
      after: createAuthMiddleware(async (ctx) => {
        if (ctx.context.returned instanceof Error) return
        if (ctx.path === "/admin/set-user-password") {
          const userId = String((ctx.body as { userId?: unknown }).userId)
          await endAllSessionsOf(userId)
          await markTemporaryPassword(userId)
        } else if (ctx.path === "/admin/ban-user") {
          await endAllSessionsOf(String((ctx.body as { userId?: unknown }).userId))
        } else if (ctx.path === "/change-password") {
          const current = ctx.context.newSession ?? ctx.context.session
          if (!current) return
          await getAuthDb().delete(schema.session).where(and(eq(schema.session.userId, current.user.id), ne(schema.session.token, current.session.token)))
          await endPreviewsStartedBy(current.user.id)
          await clearTemporaryPassword(current.user.id)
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
      rolePreview(),
      memberPassword(),
      // Login challenge OFF by default (owner, 2026-12-19): the plugin is what intercepts
      // sign-in for enrolled accounts and demands a code, so it is only registered when
      // TWO_FACTOR_LOGIN_CHALLENGE=on. Enrolment rows/flags stay in the database untouched.
      ...(twoFactorLoginChallengeEnabled()
        ? [
            twoFactor({
              issuer: "Meptor MIS",
              twoFactorTable: "twoFactor",
              accountLockout: { enabled: true, maxFailedAttempts: 5, durationSeconds: 900 },
            }),
          ]
        : []),
      nextCookies(),
    ],
  })
}

type Auth = ReturnType<typeof createAuth>
const g = globalThis as unknown as { __misAuth?: Auth; __misAuthKey?: string }

/** The settings createAuth() reads that can change while a dev server runs (an edited .env.local). Kept in memory only. */
const authSettingsKey = () =>
  [
    serverEnv.BETTER_AUTH_URL,
    serverEnv.BETTER_AUTH_SECRET,
    serverEnv.GOOGLE_CLIENT_ID,
    serverEnv.GOOGLE_CLIENT_SECRET,
    serverEnv.AUTH_COOKIE_PREFIX,
    serverEnv.TWO_FACTOR_LOGIN_CHALLENGE,
    serverEnv.DEMO_SIGNUP,
    serverEnv.MEPTOR_CLIENT_PROFILE,
  ].join("\u0000")

/** Lazily created so that importing this module never opens the database at build time; rebuilt if its settings change. */
export function getAuth(): Auth {
  const key = authSettingsKey()
  if (!g.__misAuth || g.__misAuthKey !== key) {
    g.__misAuth = createAuth()
    g.__misAuthKey = key
  }
  return g.__misAuth
}
