/**
 * Every API route and every server action, called by somebody who is not signed in. None may answer with success or reach the
 * database before it has refused. New files are found by themselves, so a route added without a guard fails here.
 */
import { beforeAll, describe, expect, it, vi } from "vitest"

const touched = vi.hoisted(() => [] as string[])
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host: "localhost" }),
  cookies: async () => ({ get: () => undefined, getAll: () => [], has: () => false, set: () => {}, delete: () => {} }),
}))
vi.mock("next/cache", async (orig) => ({ ...(await orig<object>()), revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, refresh: () => {} }))
vi.mock("next/server", async (orig) => ({ ...(await orig<object>()), connection: async () => {} }))
vi.mock("@/db/bootstrap", () => ({ ensureDatabase: async () => {}, startDatabaseBootstrap: async () => {} }))
vi.mock("@/lib/auth", async (orig) => ({ ...(await orig<object>()), getAuth: () => ({ api: { getSession: async () => null } }) }))
vi.mock("@/db", async (orig) => {
  const reach = (what: string) =>
    new Proxy(() => {}, {
      get: (_t, k) => (k === "then" ? undefined : reach(`${what}.${String(k)}`)),
      apply: () => {
        touched.push(what)
        throw new Error(`the database was reached: ${what}`)
      },
    })
  return { ...(await orig<object>()), getDb: () => reach("db"), getAuthDb: () => reach("authDb"), currentAuthDb: () => reach("authDb"), getWebhookDb: () => reach("webhookDb") }
})

/** Open to everybody on purpose, each with its own protection (limits, a signature or a one-time code). */
const PUBLIC_ROUTES = [
  "auth/[...all]", // Better Auth itself
  "demo-request", // contact and demo form: rate limit
  "demo/start", // public sign-up: rate limit, can be switched off
  "health",
  "health/live",
  "health/ready",
  "webhooks/razorpay", // signature
]
const METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"] as const
const ID = "11111111-1111-4111-8111-111111111111"

const routes = import.meta.glob("../src/app/api/**/route.ts")
const actions = import.meta.glob("../src/app/**/*actions.ts")

type Module = Record<string, unknown>
const loaded = { routes: [] as [string, Module][], actions: [] as [string, Module][] }

describe("nobody signed in", () => {
  // Nearly all the time of this file is reading the whole app in, which is slow on a busy computer; the calls themselves are quick.
  beforeAll(async () => {
    for (const [file, load] of Object.entries(routes)) loaded.routes.push([file, (await load()) as Module])
    for (const [file, load] of Object.entries(actions)) loaded.actions.push([file, (await load()) as Module])
  }, 240_000)

  it("gets a refusal from every API route", async () => {
    const wrong: string[] = []
    let called = 0
    for (const [file, mod] of loaded.routes) {
      const name = file.replace("../src/app/api/", "").replace("/route.ts", "")
      if (PUBLIC_ROUTES.includes(name)) continue
      const { NextRequest } = await import("next/server")
      for (const method of METHODS) {
        const handler = mod[method] as ((req: Request, ctx: unknown) => Promise<Response>) | undefined
        if (!handler) continue
        called++
        touched.length = 0
        const request = new NextRequest(`http://localhost/api/${name}`, {
          method,
          headers: { "content-type": "application/json", origin: "http://localhost" },
          ...(method === "GET" ? {} : { body: "{}" }),
        })
        const params = Promise.resolve(Object.fromEntries([...name.matchAll(/\[(\w+)\]/g)].map((m) => [m[1], ID])))
        const status = await handler(request, { params }).then(
          (r) => r.status,
          (e: Error) => `threw ${e.name}: ${e.message}`,
        )
        if (typeof status !== "number" || status < 400 || status >= 500 || touched.length) wrong.push(`${method} ${name}: ${status} ${touched.join(", ")}`)
      }
    }
    expect(wrong).toEqual([])
    expect(called).toBeGreaterThan(40)
  })

  it("gets a refusal from every server action", async () => {
    const wrong: string[] = []
    let called = 0
    for (const [file, mod] of loaded.actions) {
      for (const [name, action] of Object.entries(mod)) {
        if (typeof action !== "function") continue
        called++
        for (const input of [new FormData(), {}]) {
          touched.length = 0
          const answer = await (action as (...a: unknown[]) => Promise<unknown>)(input, input).catch((e: Error) => ({ error: e.message }))
          const refused = !!answer && typeof answer === "object" && ("error" in answer || "fields" in answer || (answer as { ok?: boolean }).ok === false)
          if (!refused || touched.length) wrong.push(`${file.split("/").at(-1)} ${name}: ${JSON.stringify(answer)} ${touched.join(", ")}`)
        }
      }
    }
    expect(wrong).toEqual([])
    expect(called).toBeGreaterThan(100)
  })
})
