import { describe, expect, it, vi } from "vitest"
vi.mock("server-only", () => ({}))
import { buildCsp } from "@/lib/release/csp"
import { sanitizeAuthLog } from "@/lib/auth"

describe("Content-Security-Policy", () => {
  it("production policy locks framing, plugins, base URI and form targets; no eval", () => {
    const csp = buildCsp({ NODE_ENV: "production", SUPABASE_URL: "https://abc.supabase.co" })
    expect(csp).toContain("default-src 'self'")
    expect(csp).toContain("frame-ancestors 'none'")
    expect(csp).toContain("object-src 'none'")
    expect(csp).toContain("base-uri 'self'")
    expect(csp).toContain("form-action 'self'")
    expect(csp).toContain("connect-src 'self' https://abc.supabase.co")
    expect(csp).toContain("upgrade-insecure-requests")
    expect(csp).not.toContain("unsafe-eval")
    expect(csp).not.toContain("ws:")
  })
  it("ignores a malformed storage URL and allows dev tooling only in development", () => {
    expect(buildCsp({ NODE_ENV: "production", SUPABASE_URL: "not a url" })).toContain("connect-src 'self';")
    const dev = buildCsp({ NODE_ENV: "development" })
    expect(dev).toContain("'unsafe-eval'")
    expect(dev).not.toContain("upgrade-insecure-requests")
  })
})

describe("Better Auth log redaction", () => {
  it("drops query parameters (session tokens) and long token-like strings from logged errors", () => {
    const token = "Zx9fQ2kLmN4pR7sT1uV3wY5aB8cD0eFg"
    const line = sanitizeAuthLog(`Failed query: select * from "session" where "token" = $1 params: ${token}`, [{ name: "DrizzleQueryError", cause: { code: "57014" } }])
    expect(line).not.toContain(token)
    expect(line).toContain("params: [redacted]")
    expect(line).toContain("code=57014")
    expect(sanitizeAuthLog(`token ${token} rejected`)).not.toContain(token)
  })
})
