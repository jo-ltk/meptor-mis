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
import { getDb } from "@/db"
import * as schema from "@/db/schema"

export const ac = createAccessControl(defaultStatements)
export const authRoles = {
  admin: ac.newRole({ ...adminAc.statements }),
  manager: ac.newRole({ user: [], session: [] }),
  viewer: ac.newRole({ user: [], session: [] }),
}

function createAuth() {
  return betterAuth({
    appName: "Meptor MIS",
    secret: process.env.BETTER_AUTH_SECRET,
    baseURL: process.env.BETTER_AUTH_URL,
    database: drizzleAdapter(getDb(), {
      provider: "pg",
      schema: { user: schema.user, session: schema.session, account: schema.account, verification: schema.verification },
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: 10,
      maxPasswordLength: 128,
      autoSignIn: false,
    },
    advanced: { cookiePrefix: process.env.AUTH_COOKIE_PREFIX || "mis" },
    session: {
      expiresIn: 60 * 60 * 24 * 7, // 7 days
      updateAge: 60 * 60 * 24, // refresh daily
    },
    rateLimit: { enabled: process.env.NODE_ENV === "production", window: 60, max: 100 },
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
