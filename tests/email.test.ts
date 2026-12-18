import { beforeEach, describe, expect, it, vi } from "vitest"

const { providerSend } = vi.hoisted(() => ({ providerSend: vi.fn() }))
vi.mock("resend", () => ({
  Resend: class {
    emails = { send: providerSend }
  },
}))
vi.mock("server-only", () => ({}))

import { EmailNotConfiguredError, sendEmail } from "@/lib/email"

beforeEach(() => {
  process.env.RESEND_API_KEY = "re_test_key"
  process.env.MAIL_FROM = "Meptor MIS <no-reply@example.com>"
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
})
