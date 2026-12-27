import { describe, expect, it, beforeEach, afterEach, vi } from "vitest"
import { encryptSecret, decryptSecret } from "@/lib/integrations"
import { sanitizeSentryEvent, redactString } from "@/lib/sentry-sanitize"

describe("P9-SEC-GCM hardening", () => {
  const origEnv = { ...process.env }
  beforeEach(() => {
    delete process.env.INTEGRATIONS_ENCRYPTION_KEY
    vi.stubEnv("NODE_ENV", "test")
    process.env.BETTER_AUTH_SECRET = "test-better-auth-secret-not-production-32chars"
  })
  afterEach(() => {
    vi.unstubAllEnvs()
    for (const k of Object.keys(process.env)) if (!(k in origEnv)) delete process.env[k]
    Object.assign(process.env, origEnv)
  })

  it("round-trips a secret with AES-256-GCM, 12-byte IV, 16-byte tag, 3-part format", () => {
    const enc = encryptSecret("re_test_secret_key_987654")
    expect(enc.split(":")).toHaveLength(3)
    const [iv, tag, data] = enc.split(":")
    expect(iv).toHaveLength(24) // 12 bytes hex
    expect(tag).toHaveLength(32) // 16 bytes hex
    expect(data.length).toBeGreaterThan(0)
    expect(enc).not.toContain("re_test_secret_key_987654")
    expect(decryptSecret(enc)).toBe("re_test_secret_key_987654")
  })

  it("rejects truncated authentication tag", () => {
    const enc = encryptSecret("hello")
    const [iv, tag, data] = enc.split(":")
    expect(() => decryptSecret(`${iv}:${tag.slice(0, 16)}:${data}`)).toThrow(/Invalid encrypted secret format/)
    expect(() => decryptSecret(`${iv}:${tag.slice(0, 8)}:${data}`)).toThrow(/Invalid encrypted secret format/)
  })

  it("rejects wrong IV length and malformed hex", () => {
    const enc = encryptSecret("hello")
    const [iv, tag, data] = enc.split(":")
    expect(() => decryptSecret(`${iv.slice(0, 8)}:${tag}:${data}`)).toThrow(/Invalid encrypted secret format/)
    expect(() => decryptSecret(`zz:${tag}:${data}`)).toThrow(/Invalid encrypted secret format/)
    expect(() => decryptSecret(`${iv}:${tag}`)).toThrow(/Invalid encrypted secret format/)
  })

  it("rejects tampered ciphertext / tag (GCM authentication failure) with generic error", () => {
    const enc = encryptSecret("secret-value")
    const [iv, tag, data] = enc.split(":")
    const tamperedTag = tag.slice(0, 31) + (tag[31] === "a" ? "b" : "a")
    expect(() => decryptSecret(`${iv}:${tamperedTag}:${data}`)).toThrow(/Could not decrypt integration secret/)
    const tamperedData = data.slice(0, -1) + (data.slice(-1) === "a" ? "b" : "a")
    expect(() => decryptSecret(`${iv}:${tag}:${tamperedData}`)).toThrow(/Could not decrypt integration secret/)
    // error does not leak key/secret material
    try {
      decryptSecret(`${iv}:${tamperedTag}:${data}`)
    } catch (e) {
      expect(String((e as Error).message)).not.toContain("secret-value")
      expect(String((e as Error).message)).not.toContain(tag)
    }
  })

  it("uses a dedicated INTEGRATIONS_ENCRYPTION_KEY when set (key separation)", () => {
    const a = encryptSecret("x") // under BETTER_AUTH_SECRET key
    process.env.INTEGRATIONS_ENCRYPTION_KEY = "dedicated-integration-encryption-key-32chars-min"
    const b = encryptSecret("x") // under dedicated key
    expect(a).not.toBe(b)
    expect(decryptSecret(b)).toBe("x")
    // decrypt of b does not require BETTER_AUTH_SECRET fallback; dedicated key present
  })

  it("decrypts legacy records encrypted under BETTER_AUTH_SECRET after introducing dedicated key (rotation compatibility)", () => {
    const legacy = encryptSecret("legacy-secret") // encrypted under BETTER_AUTH_SECRET
    process.env.INTEGRATIONS_ENCRYPTION_KEY = "new-dedicated-integration-encryption-key-32"
    expect(decryptSecret(legacy)).toBe("legacy-secret") // tries dedicated first, then legacy BETTER_AUTH_SECRET
  })

  it("production requires INTEGRATIONS_ENCRYPTION_KEY; no dev-only fallback", () => {
    vi.stubEnv("NODE_ENV", "production")
    delete process.env.INTEGRATIONS_ENCRYPTION_KEY
    expect(() => encryptSecret("x")).toThrow(/INTEGRATIONS_ENCRYPTION_KEY is required in production/)
  })
})

describe("P9-INFO-SENTRY beforeSend scrubbing", () => {
  it("redacts secrets/tokens/auth headers/cookies/DB URLs/webhook signatures; minimises PII", () => {
    const event = {
      message:
        "auth failed Authorization: Bearer eyJhbGciOiJIUzI1NiJ9.aaaaaaaaaa.bbbbbbbbbb session_token=abc123 password=hunter2 x-razorpay-signature=deadbeef DB=postgresql://user:pw@host:5432/db user@example.com",
      request: {
        url: "https://app.example/secret?token=abc&x=1",
        query_string: "token=abc&password=x",
        data: { password: "hunter2", email: "a@b.com", amount: 100 },
        headers: {
          authorization: "Bearer abc",
          cookie: "session=1",
          "x-razorpay-signature": "sig",
          "content-type": "application/json",
          "x-api-key": "k",
        },
        cookies: { session: "1" },
      },
      user: { id: "u1", email: "a@b.com", ip_address: "1.2.3.4", username: "u" },
      extra: { password: "p", api_key: "k", ok: "fine", nested: { secret: "s", token: "t", n: 1 } },
      contexts: { app: { app_version: "1", session_token: "x" } },
    }
    const out = sanitizeSentryEvent(structuredClone(event)) as Record<string, unknown>
    const s = JSON.stringify(out)
    expect(s).not.toContain("hunter2")
    expect(s).not.toContain("abc123")
    expect(s).not.toContain("deadbeef")
    expect(s).not.toContain("user:pw@host")
    expect(s).not.toContain("postgresql://user:pw")
    expect(s).not.toContain("a@b.com")
    expect(s).not.toContain("1.2.3.4")
    expect(s).not.toContain("Bearer abc")
    expect(s).not.toContain("session=1")
    const req = out.request as Record<string, unknown>
    expect((req.headers as Record<string, unknown>).authorization).toBeUndefined()
    expect((req.headers as Record<string, unknown>).cookie).toBeUndefined()
    expect((req.headers as Record<string, unknown>)["x-razorpay-signature"]).toBeUndefined()
    expect((req.headers as Record<string, unknown>)["x-api-key"]).toBeUndefined()
    expect(req.cookies).toBeUndefined()
    expect(req.data).toBe("[redacted]")
    expect((req.headers as Record<string, unknown>)["content-type"]).toBe("application/json") // non-sensitive preserved
    expect((out.user as Record<string, unknown>).email).toBeUndefined()
    expect((out.user as Record<string, unknown>).ip_address).toBeUndefined()
    expect((out.extra as Record<string, unknown>).password).toBe("[redacted]")
    expect((out.extra as Record<string, unknown>).ok).toBe("fine")
    expect(((out.extra as Record<string, unknown>).nested as Record<string, unknown>).secret).toBe("[redacted]")
    expect(redactString("Bearer xyz123")).toContain("[redacted]")
  })
})
