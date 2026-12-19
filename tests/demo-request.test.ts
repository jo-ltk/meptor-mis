import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

const { sendEmail, auth, PermissionError, SessionEndedError } = vi.hoisted(() => {
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return { sendEmail: vi.fn(), auth: { allowed: false }, PermissionError, SessionEndedError }
})

vi.mock("server-only", () => ({}))
vi.mock("@/lib/email", async (original) => ({ ...(await original<typeof import("@/lib/email")>()), sendEmail }))
vi.mock("@/lib/session", async (original) => ({
  ...(await original<typeof import("@/lib/session")>()),
  PermissionError,
  SessionEndedError,
}))
vi.mock("@/lib/platform-admin", async (original) => ({
  ...(await original<typeof import("@/lib/platform-admin")>()),
  requirePlatformAdmin: async () => {
    if (!auth.allowed) throw new PermissionError("Platform administrator access is required.")
    return { id: "test-admin", email: "admin@example.com" }
  },
}))
vi.mock("next/server", async (original) => ({ ...(await original<typeof import("next/server")>()), connection: async () => {} }))

import * as schema from "@/db/schema"
import { setDbForTests, type Db } from "@/db"
import { runMigrations } from "@/db/bootstrap"
import { POST } from "@/app/api/demo-request/route"
import { demoRequestKind } from "@/lib/demo-request-kind"
import { POST as retryEmail } from "@/app/api/platform/demo-requests/[id]/retry/route"

let client: PGlite
let db: Db
const id = "4f82f6ab-e8c0-4f60-9a88-a2ae5c86e48f"
const payload: Record<string, unknown> = { submissionId: id, intent: "demo", name: "Alex", email: "alex@example.com", company: "Acme" }
const request = (value: Record<string, unknown> = payload) =>
  new Request("http://localhost/api/demo-request", {
    method: "POST",
    headers: { "content-type": "application/json", "x-real-ip": "192.0.2.15" },
    body: JSON.stringify(value),
  })

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(async () => {
  await client.exec("DELETE FROM demo_requests; DELETE FROM demo_request_submissions; DELETE FROM app_rate_limits")
  auth.allowed = false
  process.env.RESEND_API_KEY = "re_test_key"
  process.env.DEMO_REQUEST_TO_EMAIL = "meptormis@gmail.com"
  process.env.DEMO_REQUEST_FROM_EMAIL = "onboarding@resend.dev"
  delete process.env.MAIL_FROM
  sendEmail.mockReset().mockResolvedValue("resend-test-id")
})

describe("demo request storage and email delivery", () => {
  it("validates required fields on the server before writing", async () => {
    const response = await POST(request({ ...payload, email: "invalid" }))
    expect(response.status).toBe(422)
    expect(await db.select().from(schema.demoRequests)).toHaveLength(0)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it("persists the request and reports accepted Resend delivery", async () => {
    const response = await POST(request())
    expect(response.status).toBe(201)
    const result = await response.json()
    expect(result).toMatchObject({ ok: true, received: true, emailStatus: "sent" })
    const [saved] = await db.select().from(schema.demoRequests)
    expect(saved).toMatchObject({
      name: "Alex",
      email: "alex@example.com",
      company: "Acme",
      emailDeliveryStatus: "sent",
      emailProviderId: "resend-test-id",
    })
    expect(sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({
        to: "meptormis@gmail.com",
        from: "onboarding@resend.dev",
        replyTo: "alex@example.com",
        idempotencyKey: `demo-request/${saved.id}`,
      }),
    )
  })

  it("stores a unique request and avoids duplicate email on repeated submission", async () => {
    const first = await POST(request())
    const again = await POST(request())
    expect((await first.json()).emailStatus).toBe("sent")
    expect(await again.json()).toMatchObject({ ok: true, received: true, duplicate: true, emailStatus: "sent" })
    expect(await db.select().from(schema.demoRequests)).toHaveLength(1)
    expect(sendEmail).toHaveBeenCalledTimes(1)
  })

  it("keeps a saved request when Resend fails and retries with the same idempotency key", async () => {
    sendEmail.mockRejectedValueOnce(new Error("provider denied"))
    const response = await POST(request())
    const result = await response.json()
    expect(response.status).toBe(201)
    expect(result).toMatchObject({ ok: true, received: true, emailStatus: "failed" })
    const [saved] = await db.select().from(schema.demoRequests)
    expect(saved.emailDeliveryStatus).toBe("failed")
    sendEmail.mockResolvedValueOnce("resend-retry-id")
    auth.allowed = true
    const retry = await retryEmail(new Request(`http://localhost/api/platform/demo-requests/${saved.id}/retry`, { method: "POST" }), {
      params: Promise.resolve({ id: saved.id }),
    })
    expect(retry.status).toBe(200)
    expect(await retry.json()).toMatchObject({ ok: true, emailStatus: "sent" })
    expect(sendEmail).toHaveBeenCalledTimes(2)
    expect(sendEmail.mock.calls[0][0].idempotencyKey).toBe(sendEmail.mock.calls[1][0].idempotencyKey)
    expect((await db.select().from(schema.demoRequests))[0].emailDeliveryStatus).toBe("sent")
  })

  it("saves the request and leaves its email notification pending when Resend settings are missing", async () => {
    delete process.env.RESEND_API_KEY
    const response = await POST(request())
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ ok: true, received: true, emailStatus: "pending" })
    const [saved] = await db.select().from(schema.demoRequests)
    expect(saved.emailDeliveryStatus).toBe("pending")
    expect(saved.emailLastError).toBe("configuration_missing:RESEND_API_KEY(missing)")
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it("returns a save error if the database transaction fails", async () => {
    const transaction = vi.spyOn(db, "transaction").mockRejectedValueOnce(new Error("database unavailable"))
    const response = await POST(request())
    expect(response.status).toBe(503)
    expect(await response.json()).toMatchObject({ ok: false })
    expect(sendEmail).not.toHaveBeenCalled()
    transaction.mockRestore()
  })

  it("retries a transient database failure once and still saves exactly one request", async () => {
    const transient = Object.assign(new Error("(EMAXCONNSESSION) max clients reached in session mode"), { code: "XX000" })
    const transaction = vi.spyOn(db, "transaction").mockRejectedValueOnce(transient)
    const response = await POST(request())
    expect(response.status).toBe(201)
    expect(await response.json()).toMatchObject({ ok: true, received: true })
    expect(await db.select().from(schema.demoRequests)).toHaveLength(1)
    transaction.mockRestore()
  })

  it("rate limits public requests by client IP", async () => {
    for (let i = 0; i < 5; i++) await POST(request({ ...payload, submissionId: crypto.randomUUID() }))
    const limited = await POST(request({ ...payload, submissionId: crypto.randomUUID() }))
    expect(limited.status).toBe(429)
  })

  it("rejects spam honeypot submissions without storing or sending", async () => {
    const response = await POST(request({ ...payload, website: "bot-filled" }))
    expect(response.status).toBe(422)
    expect(await db.select().from(schema.demoRequests)).toHaveLength(0)
    expect(sendEmail).not.toHaveBeenCalled()
  })

  it("stores a Contact page message without a company and emails it as a contact message", async () => {
    const response = await POST(
      request({ submissionId: crypto.randomUUID(), intent: "contact", name: "Sam", email: "sam@example.com", msg: "Please call me back." }),
    )
    expect(response.status).toBe(201)
    const [saved] = await db.select().from(schema.demoRequests)
    // intent stays within the 0046 CHECK ('demo' | 'buy'); the marker in the message tells the kinds apart.
    expect(saved).toMatchObject({ intent: "demo", company: "Not given", message: "[Contact form] Please call me back." })
    expect(demoRequestKind(saved.intent, saved.message)).toBe("contact")
    const mail = sendEmail.mock.calls[0][0]
    expect(mail.subject).toBe("New Meptor MIS contact message")
    expect(mail.text).toContain("Message: Please call me back.")
    expect(mail.text).not.toContain("[Contact form]")
  })

  it("requires a message for contact and a company for demo requests", async () => {
    const contact = await POST(request({ submissionId: crypto.randomUUID(), intent: "contact", name: "Sam", email: "sam@example.com" }))
    expect(contact.status).toBe(422)
    const demo = await POST(request({ ...payload, submissionId: crypto.randomUUID(), company: "" }))
    expect(demo.status).toBe(422)
    expect(await db.select().from(schema.demoRequests)).toHaveLength(0)
  })

  it("denies unauthorised access to stored requests through the email retry endpoint", async () => {
    const response = await retryEmail(new Request(`http://localhost/api/platform/demo-requests/${id}/retry`, { method: "POST" }), {
      params: Promise.resolve({ id }),
    })
    expect(response.status).toBe(403)
  })

  it("records the provider failure reason on the row instead of a bare pending/failed", async () => {
    const { EmailDeliveryError } = await import("@/lib/email")
    sendEmail.mockRejectedValueOnce(new EmailDeliveryError(403, "validation_error", false))
    const response = await POST(request())
    expect(await response.json()).toMatchObject({ emailStatus: "failed" })
    const [saved] = await db.select().from(schema.demoRequests)
    expect(saved.emailLastError).toBe("delivery_failed:403:validation_error")
  })

  it("a repeat submission retries an unsent notification instead of stranding it pending", async () => {
    delete process.env.RESEND_API_KEY
    expect(await (await POST(request())).json()).toMatchObject({ emailStatus: "pending" })
    expect(sendEmail).not.toHaveBeenCalled()
    process.env.RESEND_API_KEY = "test-key"
    const again = await POST(request())
    expect(await again.json()).toMatchObject({ ok: true, duplicate: true, emailStatus: "sent" })
    expect(sendEmail).toHaveBeenCalledTimes(1)
    expect(await db.select().from(schema.demoRequests)).toHaveLength(1)
  })
})
