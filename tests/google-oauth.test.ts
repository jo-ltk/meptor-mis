/**
 * Google sign-in guard rails (src/lib/auth.ts): offered only when configured, never signs anyone up, never links by email at
 * sign-in, and never lets an account with MFA skip its authenticator code through an OAuth session.
 */
import { describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

import { googleProviderConfig, isGoogleSignInConfigured, isOAuthSessionPath, OAUTH_TWO_FACTOR_REQUIRED, refuseOAuthSessionForTwoFactorUser } from "@/lib/auth"
import { googleErrorMessage } from "@/lib/auth-adapter"

const ctx = (path: string, user: { twoFactorEnabled?: boolean } | null) => ({
  path,
  context: { internalAdapter: { findUserById: vi.fn(async () => user) } },
})

describe("Google provider configuration", () => {
  it("is off unless both the client id and the secret are set", () => {
    expect(googleProviderConfig({})).toBeUndefined()
    expect(googleProviderConfig({ GOOGLE_CLIENT_ID: "id" })).toBeUndefined()
    expect(googleProviderConfig({ GOOGLE_CLIENT_SECRET: "secret" })).toBeUndefined()
    expect(googleProviderConfig({ GOOGLE_CLIENT_ID: "  ", GOOGLE_CLIENT_SECRET: "secret" })).toBeUndefined()
    expect(isGoogleSignInConfigured({})).toBe(false)
  })

  it("never allows sign-up through Google", () => {
    const cfg = googleProviderConfig({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })
    expect(cfg?.google).toMatchObject({ clientId: "id", clientSecret: "secret", disableSignUp: true })
    expect(isGoogleSignInConfigured({ GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "secret" })).toBe(true)
  })
})

describe("OAuth sessions for accounts with MFA", () => {
  it("recognises the endpoints that create a session from an identity provider", () => {
    for (const p of ["/callback/google", "/callback/:id", "/sign-in/social", "/oauth2/callback/x", "/one-tap/callback"]) expect(isOAuthSessionPath(p), p).toBe(true)
    for (const p of ["/sign-in/email", "/two-factor/verify-totp", "/admin/impersonate-user", "/reset-password", "", undefined, null]) expect(isOAuthSessionPath(p), String(p)).toBe(false)
  })

  it("refuses a Google session for a user with MFA, with a code the login page explains", async () => {
    const err = await refuseOAuthSessionForTwoFactorUser({ userId: "u1" }, ctx("/callback/:id", { twoFactorEnabled: true })).catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect((err as { body?: { code?: string } }).body?.code).toBe(OAUTH_TWO_FACTOR_REQUIRED)
    expect(googleErrorMessage(OAUTH_TWO_FACTOR_REQUIRED)).toMatch(/two-step verification/)
  })

  it("allows a Google session for a user without MFA, and never touches password or 2FA sign-ins", async () => {
    await expect(refuseOAuthSessionForTwoFactorUser({ userId: "u1" }, ctx("/callback/:id", { twoFactorEnabled: false }))).resolves.toBeUndefined()
    const pw = ctx("/sign-in/email", { twoFactorEnabled: true })
    await expect(refuseOAuthSessionForTwoFactorUser({ userId: "u1" }, pw)).resolves.toBeUndefined()
    expect(pw.context.internalAdapter.findUserById).not.toHaveBeenCalled()
    await expect(refuseOAuthSessionForTwoFactorUser({ userId: "u1" }, null)).resolves.toBeUndefined()
  })
})

describe("login page messages for Google errors", () => {
  it("explains every expected outcome in plain language and has a safe default", () => {
    expect(googleErrorMessage(null)).toBeNull()
    expect(googleErrorMessage("access_denied")).toMatch(/cancelled/)
    expect(googleErrorMessage("account_not_linked")).toMatch(/Account → Security/)
    expect(googleErrorMessage("signup_disabled")).toMatch(/administrator/)
    expect(googleErrorMessage("BANNED_USER")).toMatch(/disabled/)
    expect(googleErrorMessage("<script>")).toMatch(/did not complete/)
  })
})
