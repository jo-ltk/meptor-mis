/** What really leaves the server for Sentry, with our own set-up: the real SDK, sending to a stand-in instead of the network. */
import * as Sentry from "@sentry/nextjs"
import { afterAll, expect, it, vi } from "vitest"

import { sanitizeSentrySpan } from "@/lib/sentry-privacy"
import { sanitizeSentryEvent } from "@/lib/sentry-sanitize"

const { sent } = vi.hoisted(() => {
  process.env.NEXT_PUBLIC_SENTRY_DSN = "http://abc@127.0.0.1:9/1"
  return { sent: [] as string[] }
})
vi.mock("@sentry/nextjs", async (original) => {
  const real = await original<typeof import("@sentry/nextjs")>()
  const transport = () => ({
    send: async (envelope: unknown) => {
      sent.push(JSON.stringify(envelope))
      return {}
    },
    flush: async () => true,
  })
  return { ...real, init: (options: object) => real.init({ ...options, tracesSampleRate: 1, transport } as never) }
})

const secret = { password: "Hunter2-secret", name: "AshaFake", phone: "9847000000", ip: "203.0.113.9", reset: "reset-key-123", invite: "invite-key-456" }

afterAll(() => Sentry.close(100))

it("sends timing records and errors without passwords, names, phone numbers, IP addresses or link keys", async () => {
  await import("@/sentry.server.config")
  const options = Sentry.getClient()!.getOptions()
  expect(options.dataCollection).toMatchObject({ httpBodies: [], userInfo: false, urlQueryParams: false, stackFrameVariables: false })

  Sentry.startSpan({ name: "GET /dashboard/leads", attributes: { "http.route": "/dashboard/leads" } }, () =>
    Sentry.startSpan(
      {
        name: `fetch /dashboard/leads?q=${secret.name}`,
        attributes: {
          "http.request.body.data": JSON.stringify({ password: secret.password }),
          "http.target": `/dashboard/leads?q=${secret.name}&phone=${secret.phone}`,
          "url.full": `https://app.example/api/auth/reset-password/${secret.reset}?token=${secret.invite}`,
          "url.query": `q=${secret.name}`,
          "client.address": secret.ip,
          "user.ip_address": secret.ip,
          "db.query.text": "select id from leads where name = $1",
        },
      },
      () => undefined,
    ),
  )
  Sentry.captureException(new Error(`Failed query: select id from leads where name = $1\nparams: ${secret.name},+91${secret.phone}`))
  // A clicked button is described by its label, and Next.js logs whole addresses.
  Sentry.addBreadcrumb({ category: "ui.click", message: `a.btn[aria-label="Call ${secret.name}, ${secret.phone}"]` })
  Sentry.addBreadcrumb({ category: "console", message: "x", data: { arguments: [`Failed to fetch https://app.example/dashboard/leads?q=${secret.name}`] } })
  Sentry.captureException(new Error(`No page for /dashboard/invitations/accept?token=${secret.invite}`))
  await Sentry.flush(2000)

  const all = sent.join("\n")
  expect(all).toContain("/dashboard/leads")
  expect(all).toContain("select id from leads where name = $1")
  expect(all).toContain("Failed query")
  expect(all).toContain("a.btn[aria-label]")
  for (const text of Object.values(secret)) expect(all, text).not.toContain(text)
})

it("cleans the request name in the trace header", () => {
  const dsc = { transaction: `GET /login/reset-password?token=${secret.reset}` }
  Sentry.getClient()!.emit("createDsc", dsc as never)
  expect(dsc.transaction).toBe("GET /login/reset-password")
})

it("is not slowed down by a very long address", () => {
  for (const target of ["/".repeat(100_000), "a".repeat(100_000), "?a".repeat(50_000), "a@".repeat(50_000), '[title="'.repeat(12_000)]) {
    const start = performance.now()
    sanitizeSentrySpan({ name: target, attributes: { "http.target": target } })
    expect(performance.now() - start).toBeLessThan(150)
  }
})

it("cleans page addresses in the stack and values quoted by PostgreSQL, and keeps the trace link", () => {
  const trace = { trace_id: "0123456789abcdef0123456789abcdef", span_id: "0123456789abcdef" }
  const event = sanitizeSentryEvent({
    exception: {
      values: [
        {
          value: `invalid input syntax for type integer: "${secret.name} ${secret.phone}"`,
          stacktrace: { frames: [{ filename: `https://app.example/dashboard/leads?q=${secret.name}`, lineno: 1 }, { filename: "app:///chunks/a.js" }] },
        },
      ],
    },
    contexts: { trace },
  })
  expect(JSON.stringify(event)).not.toContain(secret.name)
  expect(event.exception.values[0].value).toContain("invalid input syntax for type integer")
  expect(event.exception.values[0].stacktrace.frames.map((f) => f.filename)).toEqual(["https://app.example/dashboard/leads", "app:///chunks/a.js"])
  expect(event.contexts.trace).toEqual(trace)
})
