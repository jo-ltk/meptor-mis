import { describe, expect, it } from "vitest"
import { resolveStagingBaseUrl } from "@/lib/release/staging-url"

describe("staging Playwright URL safety", () => {
  const allowlisted = { STAGING_BASE_URL: "https://mis-staging.example.net", STAGING_ALLOWED_HOSTS: "mis-staging.example.net" }

  it("requires an explicit staging URL", () => {
    expect(() => resolveStagingBaseUrl({})).toThrow(/STAGING_BASE_URL is required/)
  })

  it("accepts only an explicitly allow-listed remote HTTPS origin", () => {
    expect(resolveStagingBaseUrl(allowlisted)).toBe("https://mis-staging.example.net")
    expect(() => resolveStagingBaseUrl({ ...allowlisted, STAGING_BASE_URL: "https://other.example.net" })).toThrow(
      /not in STAGING_ALLOWED_HOSTS/,
    )
    expect(() => resolveStagingBaseUrl({ ...allowlisted, STAGING_BASE_URL: "http://mis-staging.example.net" })).toThrow(/HTTPS/)
  })

  it("rejects the production hostname including case and trailing-dot variants", () => {
    expect(() => resolveStagingBaseUrl({ STAGING_BASE_URL: "https://meptor-mis.vercel.app" })).toThrow(/production host/)
    expect(() => resolveStagingBaseUrl({ STAGING_BASE_URL: "https://MEPTOR-MIS.VERCEL.APP." })).toThrow(/production host/)
    expect(() => resolveStagingBaseUrl({ ...allowlisted, STAGING_ALLOWED_HOSTS: "mis-staging.example.net,meptor-mis.vercel.app" })).toThrow(
      /must not include/,
    )
  })

  it("rejects localhost unless the explicit local-test switch is enabled", () => {
    const local = { STAGING_BASE_URL: "http://localhost:3000" }
    expect(() => resolveStagingBaseUrl(local)).toThrow(/STAGING_ALLOW_LOCAL/)
    expect(resolveStagingBaseUrl({ ...local, STAGING_ALLOW_LOCAL: "1" })).toBe("http://localhost:3000")
  })

  it("rejects credentials, non-origin paths, queries, fragments, and nonstandard remote ports", () => {
    expect(() => resolveStagingBaseUrl({ ...allowlisted, STAGING_BASE_URL: "https://user:pass@mis-staging.example.net" })).toThrow(
      /bare origin/,
    )
    expect(() => resolveStagingBaseUrl({ ...allowlisted, STAGING_BASE_URL: "https://mis-staging.example.net/app" })).toThrow(/bare origin/)
    expect(() => resolveStagingBaseUrl({ ...allowlisted, STAGING_BASE_URL: "https://mis-staging.example.net/?token=x" })).toThrow(
      /bare origin/,
    )
    expect(() => resolveStagingBaseUrl({ ...allowlisted, STAGING_BASE_URL: "https://mis-staging.example.net:8443" })).toThrow(
      /standard HTTPS port/,
    )
  })

  it("does not echo URL values in validation errors", () => {
    const unsafe = "https://private-token@meptor-mis.vercel.app"
    try {
      resolveStagingBaseUrl({ STAGING_BASE_URL: unsafe })
    } catch (error) {
      expect(String(error)).not.toContain("private-token")
      return
    }
    throw new Error("Expected unsafe URL to be rejected.")
  })
})
