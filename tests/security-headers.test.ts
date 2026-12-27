import { afterEach, describe, expect, it, vi } from "vitest"
vi.mock("server-only", () => ({}))
import { buildCsp } from "@/lib/release/csp"
import { sanitizeAuthLog } from "@/lib/auth"
import { DEFAULT_SENTRY_DSN } from "@/config/public"

describe("Sentry DSN profile handling", () => {
  afterEach(() => void vi.unstubAllEnvs())
  // The value is read once, when the page's code loads.
  const dsnWith = async (value: string | undefined) => {
    vi.stubEnv("NEXT_PUBLIC_SENTRY_DSN", value)
    vi.resetModules()
    return (await import("@/config/public")).publicEnv.sentryDsn
  }
  it("uses the configured default unless a profile explicitly disables telemetry", async () => {
    expect(await dsnWith(undefined)).toBe(DEFAULT_SENTRY_DSN)
    expect(await dsnWith("")).toBe("")
    expect(await dsnWith("https://key@example.ingest.sentry.io/1")).toBe("https://key@example.ingest.sentry.io/1")
  })
})

describe("Content-Security-Policy", () => {
  it("production policy locks framing, plugins, base URI and form targets; no eval", () => {
    const csp = buildCsp({
      NODE_ENV: "production",
      SUPABASE_URL: "https://abc.supabase.co",
      NEXT_PUBLIC_SENTRY_DSN: "https://key@o123.ingest.sentry.io/456",
    })
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
    expect(csp).toContain("form-action 'self'")
    // Only Razorpay's payment window may be framed, and only its checkout script loaded from outside.
    expect(csp).toContain("frame-src 'self' https://*.razorpay.com;")
    expect(csp).toContain("script-src 'self' 'unsafe-inline' 'wasm-unsafe-eval' https://checkout.razorpay.com;")
    expect(csp).toContain("connect-src 'self' https://abc.supabase.co")
    expect(csp).toContain("upgrade-insecure-requests")
    // WebAssembly only (the picture reader of Drop-to-Fill), never eval().
    expect(csp).toContain("'wasm-unsafe-eval'")
    expect(csp).not.toContain("'unsafe-eval'")
    expect(csp).not.toContain("ws:")
  })
  it("ignores a malformed storage URL and allows dev tooling only in development", () => {
    expect(buildCsp({ NODE_ENV: "production", SUPABASE_URL: "not a url", NEXT_PUBLIC_SENTRY_DSN: "" })).toContain("connect-src 'self' https://*.razorpay.com;")
    expect(buildCsp({ NODE_ENV: "production", NEXT_PUBLIC_SENTRY_DSN: "https://key@o123.ingest.sentry.io/456" })).toContain(
      "connect-src 'self' https://o123.ingest.sentry.io",
    )
    const dev = buildCsp({ NODE_ENV: "development" })
    expect(dev).toContain("'unsafe-eval'")
    expect(dev).not.toContain("upgrade-insecure-requests")
  })
})

describe("Better Auth log redaction", () => {
  it("drops query parameters (session tokens) and long token-like strings from logged errors", () => {
    const token = "Zx9fQ2kLmN4pR7sT1uV3wY5aB8cD0eFg"
    const line = sanitizeAuthLog(`Failed query: select * from "session" where "token" = $1 params: ${token}`, [
      { name: "DrizzleQueryError", cause: { code: "57014" } },
    ])
    expect(line).not.toContain(token)
    expect(line).toContain("params: [redacted]")
    expect(line).toContain("code=57014")
    expect(sanitizeAuthLog(`token ${token} rejected`)).not.toContain(token)
  })
})
