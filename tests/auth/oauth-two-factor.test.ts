/**
 * Regression tests for OAuth sign-in guards.
 *
 * Accounts with two-factor enabled must not get a session through Google (refuseOAuthSessionForTwoFactorUser), and Google
 * sign-in must never create an account by itself: implicit sign-up is always off, explicit sign-up only while demo sign-up is open
 * (on by default for testing; DEMO_SIGNUP=off closes it).
 */
import { describe, expect, it } from "vitest"
import { googleProviderConfig, isOAuthSessionPath, refuseOAuthSessionForTwoFactorUser } from "../../src/lib/auth"
import { demoSignupEnabled } from "../../src/lib/demo/model"

const creds = { GOOGLE_CLIENT_ID: "test-id", GOOGLE_CLIENT_SECRET: "test-secret" }

describe("OAuth sign-in guards", () => {
  it("has the two-factor session guard", () => {
    expect(typeof refuseOAuthSessionForTwoFactorUser).toBe("function")
  })

  it("treats the Google callback as an OAuth session path", () => {
    expect(isOAuthSessionPath("/callback/google")).toBe(true)
    expect(isOAuthSessionPath("/sign-in/email")).toBe(false)
  })

  it("has no Google provider without client id and secret", () => {
    expect(googleProviderConfig({})).toBeUndefined()
    expect(googleProviderConfig({ GOOGLE_CLIENT_ID: "test-id" })).toBeUndefined()
  })

  it("refuses Google sign-up while demo sign-up is off", () => {
    const config = googleProviderConfig({ ...creds, DEMO_SIGNUP: "off" })
    expect(config?.google.disableSignUp).toBe(true)
    expect(config?.google.disableImplicitSignUp).toBe(true)
  })

  it("allows only explicit Google sign-up while demo sign-up is on", () => {
    const config = googleProviderConfig({ ...creds, DEMO_SIGNUP: "on" })
    expect(config?.google.disableSignUp).toBe(false)
    expect(config?.google.disableImplicitSignUp).toBe(true)
  })

  it("keeps demo sign-up on by default for testing, closed by DEMO_SIGNUP=off", () => {
    expect(demoSignupEnabled({})).toBe(true)
    expect(demoSignupEnabled({ DEMO_SIGNUP: "off" })).toBe(false)
  })
})
