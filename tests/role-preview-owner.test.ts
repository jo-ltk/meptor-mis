import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))

// The browser's cookie jar: next/headers reads it; keepCookies() below stores what the sign-in calls set.
const jar = new Map<string, string>()
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }),
}))

import { leaveDemoRole, viewAsDemoRole } from "@/app/(app)/dashboard/demo-role-actions"
import { setDbForTests, type Db } from "@/db"
import { runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { getAuth } from "@/lib/auth"
import { demoRoleEmail } from "@/lib/demo-roles"
import { createOrganisationForUser } from "@/lib/organisation-context"

const password = "test-only-password-123"
let client: PGlite
let db: Db
const org: Record<string, string> = {}
const uid: Record<string, string> = {}

/** Next.js stores the cookies of auth.api calls through its own request store, which does not exist here: keep them in the jar instead. */
function keepCookies() {
  const api = getAuth().api as unknown as Record<string, (input: object) => Promise<unknown>>
  for (const name of ["signInEmail", "startRolePreview", "impersonateUser", "stopImpersonating"]) {
    const original = api[name]
    api[name] = async (input) => {
      const res = (await original({ ...input, returnHeaders: true })) as { headers: Headers; response: unknown }
      for (const line of res.headers.getSetCookie()) {
        const [pair, ...attributes] = line.split(";")
        const at = pair.indexOf("=")
        if (attributes.some((a) => /^\s*max-age=0$/i.test(a))) jar.delete(pair.slice(0, at))
        else jar.set(pair.slice(0, at), pair.slice(at + 1))
      }
      return res.response
    }
  }
}

const signIn = async (email: string) => {
  jar.clear()
  await getAuth().api.signInEmail({ body: { email, password } })
}
const current = async () => {
  const { headers } = await import("next/headers")
  return getAuth().api.getSession({ headers: await headers() })
}
const previewSessions = async () => (await db.select().from(s.session)).filter((x) => x.impersonatedBy).length

describe("View as role for a workspace owner whose platform role is viewer", () => {
  beforeAll(async () => {
    client = new PGlite()
    db = drizzle({ client, schema: s }) as unknown as Db
    await runMigrations(db, "pglite")
    setDbForTests(db)
    keepCookies()
    for (const key of ["owner", "other", "member"]) {
      const res = await getAuth().api.createUser({ body: { email: `${key}@example.com`, password, name: key, role: "viewer" } })
      uid[key] = res.user.id
    }
    for (const key of ["owner", "other"]) {
      const created = await createOrganisationForUser({ userId: uid[key], name: `${key} org`, slug: `${key}-org` } as never)
      org[key] = (created as { organisationId: string }).organisationId
    }
    await db.insert(s.organisationMembers).values({ organisationId: org.owner, userId: uid.member, role: "employee", isDefault: true })
  })
  afterAll(async () => {
    setDbForTests(undefined)
    await client.close()
  })

  it("switches to each role's preview account and back to the owner", async () => {
    await signIn("owner@example.com")
    for (const role of ["manager", "employee", "viewer"] as const) {
      expect(await viewAsDemoRole({ role })).toEqual({ ok: true, data: true })
      const preview = await current()
      expect(preview?.user.email).toBe(demoRoleEmail(role, org.owner))
      expect((preview?.session as { impersonatedBy?: string }).impersonatedBy).toBe(uid.owner)
      expect(await leaveDemoRole()).toEqual({ ok: true, data: true })
      expect((await current())?.user.email).toBe("owner@example.com")
    }
  })

  it("refuses an ordinary member of the workspace", async () => {
    await signIn("member@example.com")
    const before = await previewSessions()
    expect((await viewAsDemoRole({ role: "viewer" })).ok).toBe(false)
    const [preview] = await db.select().from(s.user).where(eq(s.user.email, demoRoleEmail("viewer", org.owner)))
    const { headers } = await import("next/headers")
    await expect(getAuth().api.startRolePreview({ body: { userId: preview.id }, headers: await headers() })).rejects.toMatchObject({ statusCode: 403 })
    expect(await previewSessions()).toBe(before)
  })

  it("never opens a real person, another workspace's preview account, or a preview from a preview", async () => {
    await signIn("other@example.com")
    const { headers } = await import("next/headers")
    const start = async (userId: string) => getAuth().api.startRolePreview({ body: { userId }, headers: await headers() })
    const [foreign] = await db.select().from(s.user).where(eq(s.user.email, demoRoleEmail("viewer", org.owner)))
    const before = await previewSessions()
    for (const id of [foreign.id, uid.owner, uid.member, uid.other, "missing"]) await expect(start(id)).rejects.toMatchObject({ statusCode: 403 })
    await signIn("owner@example.com")
    await expect(start(uid.member)).rejects.toMatchObject({ statusCode: 403 })
    expect(await previewSessions()).toBe(before)
    await start(foreign.id)
    await expect(start(foreign.id)).rejects.toMatchObject({ statusCode: 403 })
  })

  it("cannot be called over HTTP, and the admin plugin still refuses this owner", async () => {
    await signIn("owner@example.com")
    const { headers } = await import("next/headers")
    const cookie = (await headers()).get("cookie")!
    for (const path of ["start-role-preview", "startRolePreview", "role-preview/start"]) {
      const res = await getAuth().handler(
        new Request(`http://localhost:3000/api/auth/${path}`, {
          method: "POST",
          headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
          body: JSON.stringify({ userId: uid.member }),
        }),
      )
      expect(res.status).toBe(404)
    }
    await expect(getAuth().api.impersonateUser({ body: { userId: uid.member }, headers: await headers() })).rejects.toMatchObject({ statusCode: 403 })
  })
})
