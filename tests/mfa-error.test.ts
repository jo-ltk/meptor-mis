import { describe, expect, it } from "vitest"

import { mfaSetupErrorMessage } from "@/lib/mfa-error"

describe("mfaSetupErrorMessage", () => {
  it("names a wrong password as a wrong password", () => {
    expect(mfaSetupErrorMessage({ code: "INVALID_PASSWORD", status: 400 })).toMatch(/password is incorrect/i)
  })
  it("names an already-enabled authenticator", () => {
    expect(mfaSetupErrorMessage({ code: "TOTP_ALREADY_ENABLED", status: 400 })).toMatch(/already set up/i)
  })
  it("names an expired session and a rate limit", () => {
    expect(mfaSetupErrorMessage({ code: "UNAUTHORIZED", status: 401 })).toMatch(/session has expired/i)
    expect(mfaSetupErrorMessage({ status: 429 })).toMatch(/too many attempts/i)
  })
  it("calls a server/database failure a server problem, not a password problem", () => {
    const msg = mfaSetupErrorMessage({ status: 500 })
    expect(msg).toMatch(/server could not start/i)
    expect(msg).toMatch(/not a password problem/i)
    expect(mfaSetupErrorMessage(null)).toMatch(/server could not start/i)
  })
})
