/** What really leaves the server for Sentry, with our own set-up: the real SDK, sending to a stand-in instead of the network. */
import * as Sentry from "@sentry/nextjs"
import { afterAll, expect, it, vi } from "vitest"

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
  await Sentry.flush(2000)

  const all = sent.join("\n")
  expect(all).toContain("/dashboard/leads")
  expect(all).toContain("select id from leads where name = $1")
  expect(all).toContain("Failed query")
  for (const text of Object.values(secret)) expect(all, text).not.toContain(text)
})
