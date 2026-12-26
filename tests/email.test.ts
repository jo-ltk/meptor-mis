import { beforeEach, describe, expect, it, vi } from "vitest"

const { providerSend } = vi.hoisted(() => ({ providerSend: vi.fn() }))
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: providerSend }
  },
}))
vi.mock("server-only", () => ({}))

import { demoEmailSettings, EmailDeliveryError, EmailNotConfiguredError, emailHealth, sendEmail } from "@/lib/email"

beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test_key"
  process.env.MAIL_FROM = "Meptor MIS <no-reply@example.com>"
  delete process.env.DEMO_REQUEST_FROM_EMAIL
  delete process.env.DEMO_REQUEST_TO_EMAIL
  delete (globalThis as { __misEmailOutcome?: unknown }).__misEmailOutcome
  providerSend.mockReset().mockResolvedValue({ data: { id: "email_123" }, error: null })
})

describe("Resend email helper", () => {
  it("uses the SDK on the server and forwards reply-to and idempotency options", async () => {
    await expect(
      sendEmail({
        to: "admin@example.com",
        from: "onboarding@resend.dev",
        replyTo: "lead@example.com",
        subject: "New demo request",
        html: "<p>New request</p>",
        text: "New request",
        idempotencyKey: "demo-request/123",
      }),
    ).resolves.toBe("email_123")
    expect(providerSend).toHaveBeenCalledWith(
      {
        from: "onboarding@resend.dev",
        to: ["admin@example.com"],
        replyTo: "lead@example.com",
        subject: "New demo request",
        html: "<p>New request</p>",
        text: "New request",
      },
      { idempotencyKey: "demo-request/123" },
    )
  })

  it("rejects a Resend provider error without exposing response data", async () => {
    providerSend.mockResolvedValueOnce({ data: null, error: { statusCode: 401, message: "secret response" } })
    let caught: unknown
    try {
      await sendEmail({ to: "admin@example.com", subject: "x", html: "x", text: "x" })
    } catch (error) {
      caught = error
    }
    expect(String(caught)).toContain("HTTP 401")
    expect(String(caught)).not.toContain("secret response")
  })

  it("requires server-side provider credentials", async () => {
    delete process.env.RESEND_API_KEY
    await expect(sendEmail({ to: "admin@example.com", subject: "x", html: "x", text: "x" })).rejects.toBeInstanceOf(EmailNotConfiguredError)
    expect(providerSend).not.toHaveBeenCalled()
  })

  it("falls back to DEMO_REQUEST_FROM_EMAIL for password-reset mail when MAIL_FROM is missing (the split-sender bug)", async () => {
    delete process.env.MAIL_FROM
    process.env.DEMO_REQUEST_FROM_EMAIL = "Meptor MIS <no-reply@example.com>"
    await expect(sendEmail({ to: "user@example.com", subject: "x", html: "x", text: "x" })).resolves.toBe("email_123")
    expect(providerSend.mock.calls[0][0].from).toBe("Meptor MIS <no-reply@example.com>")
  })

  it("falls back to MAIL_FROM for demo notifications and names the missing recipient variable", () => {
    delete process.env.DEMO_REQUEST_FROM_EMAIL
    expect(() => demoEmailSettings()).toThrowError(/DEMO_REQUEST_TO_EMAIL/)
    process.env.DEMO_REQUEST_TO_EMAIL = "inbox@example.com"
    expect(demoEmailSettings()).toEqual({ to: "inbox@example.com", from: "Meptor MIS <no-reply@example.com>" })
  })

  it("names every missing variable instead of failing silently, and health reports it", async () => {
    delete process.env.RESEND_API_KEY
    delete process.env.MAIL_FROM
    const health = emailHealth()
    expect(health.status).toBe("unconfigured")
    expect(health.problems.map((p) => p.variable)).toEqual(expect.arrayContaining(["RESEND_API_KEY", "MAIL_FROM", "DEMO_REQUEST_TO_EMAIL"]))
    const err = await sendEmail({ to: "user@example.com", subject: "x", html: "x", text: "x" }).catch((e: unknown) => e)
    expect(err).toBeInstanceOf(EmailNotConfiguredError)
    expect((err as EmailNotConfiguredError).problems.map((p) => p.variable)).toContain("RESEND_API_KEY")
    expect(providerSend).not.toHaveBeenCalled()
  })

  it("rejects the resend.dev test sender in production for transactional mail too", async () => {
    vi.stubEnv("NODE_ENV", "production")
    process.env.MAIL_FROM = "onboarding@resend.dev"
    try {
      const err = await sendEmail({ to: "user@example.com", subject: "x", html: "x", text: "x" }).catch((e: unknown) => e)
      expect(err).toBeInstanceOf(EmailNotConfiguredError)
      expect((err as EmailNotConfiguredError).problems).toContainEqual({ variable: "MAIL_FROM", problem: "unverified_sender" })
      expect(providerSend).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it("tolerates whitespace/quotes pasted into Vercel values", async () => {
    process.env.RESEND_API_KEY = "test-key"
    process.env.MAIL_FROM = ' "Meptor MIS <no-reply@example.com>" '
    await expect(sendEmail({ to: "user@example.com", subject: "x", html: "x", text: "x" })).resolves.toBe("email_123")
    expect(providerSend.mock.calls[0][0].from).toBe("Meptor MIS <no-reply@example.com>")
  })

  it("retries transient provider failures with the same idempotency key", async () => {
    providerSend
      .mockResolvedValueOnce({ data: null, error: { statusCode: 503, name: "application_error", message: "down" } })
      .mockResolvedValueOnce({ data: null, error: { statusCode: 429, name: "rate_limit_exceeded", message: "slow" } })
      .mockResolvedValueOnce({ data: { id: "email_retry" }, error: null })
    await expect(sendEmail({ to: "user@example.com", subject: "x", html: "x", text: "x", retryDelaysMs: [0, 0] })).resolves.toBe(
      "email_retry",
    )
    expect(providerSend).toHaveBeenCalledTimes(3)
    const keys = providerSend.mock.calls.map((c) => c[1].idempotencyKey)
    expect(new Set(keys).size).toBe(1)
    expect(keys[0]).toBeTruthy()
  })

  it("gives up within about 10 seconds when the provider never answers", async () => {
    vi.useFakeTimers()
    try {
      providerSend.mockReturnValue(new Promise(() => {}))
      const started = Date.now()
      const sent = sendEmail({ to: "user@example.com", subject: "x", html: "x", text: "x" }).catch((e: unknown) => ({ e, after: Date.now() - started }))
      await vi.advanceTimersByTimeAsync(20_000)
      const r = (await sent) as { e: unknown; after: number }
      expect(r.e).toMatchObject({ providerName: "timeout", transient: true })
      expect(r.after).toBeLessThanOrEqual(10_000)
      expect(providerSend).toHaveBeenCalledTimes(2)
    } finally {
      vi.useRealTimers()
    }
  })

  it("does not retry a 403 (unverified domain) and health then reports misconfigured", async () => {
    process.env.DEMO_REQUEST_TO_EMAIL = "inbox@example.com"
    providerSend.mockResolvedValue({ data: null, error: { statusCode: 403, name: "validation_error", message: "domain not verified" } })
    const err = await sendEmail({ to: "user@example.com", subject: "x", html: "x", text: "x", retryDelaysMs: [0, 0] }).catch(
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(EmailDeliveryError)
    expect(err).toMatchObject({ statusCode: 403, providerName: "validation_error", transient: false })
    expect(providerSend).toHaveBeenCalledTimes(1)
    expect(emailHealth().status).toBe("misconfigured")
  })
})
