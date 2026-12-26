/**
 * "View as role" opens an account with a predictable address. Nobody may prepare that account in advance and keep a way into it.
 */
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

vi.mock("server-only", () => ({}))
const jar = new Map<string, string>()
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ cookie: [...jar].map(([k, v]) => `${k}=${v}`).join("; ") }),
}))

import { viewAsDemoRole } from "@/app/(app)/dashboard/demo-role-actions"
import { setDbForTests, type Db } from "@/db"
import { runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { getAuth } from "@/lib/auth"
import { demoSignupSchema } from "@/lib/demo/model"
import { demoRoleEmail } from "@/lib/demo-roles"
import { createOrganisationForUser } from "@/lib/organisation-context"
import type { CurrentUser } from "@/lib/session"
import { addMemberWithSignIn } from "@/lib/team/add-member"

const password = "test-only-password-123"
let client: PGlite
let db: Db
const org: Record<string, string> = {}
const uid: Record<string, string> = {}

const auth = (path: string, body?: unknown, cookie = "") =>
  getAuth().handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: body ? "POST" : "GET",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
      body: body ? JSON.stringify(body) : undefined,
    }),
  )
async function signIn(email: string) {
  const r = await auth("/sign-in/email", { email, password })
  if (r.status !== 200) return null
  return r.headers.getSetCookie().map((c) => c.split(";", 1)[0])
}
async function actAs(email: string) {
  jar.clear()
  for (const pair of (await signIn(email))!) jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1))
}
const plant = async (role: "manager" | "employee" | "viewer") =>
  (await getAuth().api.createUser({ body: { email: demoRoleEmail(role, org.victim), password, name: "planted", role } })).user.id
const victimMembers = async () =>
  (await db.select().from(s.organisationMembers).where(eq(s.organisationMembers.organisationId, org.victim))).map((m) => m.userId)

beforeAll(async () => {
  process.env.AUTH_SIGNIN_RATE_LIMIT_MAX = "1000"
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  await runMigrations(db, "pglite")
  setDbForTests(db)
  for (const key of ["victim", "attacker"]) {
    uid[key] = (await getAuth().api.createUser({ body: { email: `${key}@example.com`, password, name: key, role: "viewer" } })).user.id
    org[key] = ((await createOrganisationForUser({ userId: uid[key], name: `${key} org`, slug: `${key}-org` } as never)) as { organisationId: string }).organisationId
  }
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(() => jar.clear())

describe("a role preview account that somebody else prepared", () => {
  it("cannot be signed in to after the administrator uses the preview", async () => {
    const planted = await plant("viewer")
    const early = (await signIn(demoRoleEmail("viewer", org.victim)))!.join("; ")
    await actAs("victim@example.com")
    expect((await viewAsDemoRole({ role: "viewer" })).ok).toBe(true)
    expect(await signIn(demoRoleEmail("viewer", org.victim))).toBeNull()
    expect(await (await auth("/get-session", undefined, early)).json()).toBeNull()
    expect(await victimMembers()).not.toContain(planted)
    expect(await victimMembers()).toHaveLength(2)
  })

  it("is never let into the organisation while it belongs to another one", async () => {
    const planted = await plant("manager")
    await db.insert(s.organisationMembers).values({ organisationId: org.attacker, userId: planted, role: "manager", isDefault: true })
    await actAs("victim@example.com")
    expect((await viewAsDemoRole({ role: "manager" })).ok).toBe(false)
    expect(await victimMembers()).not.toContain(planted)
  })

  it("loses its password when it was let in earlier", async () => {
    const planted = await plant("employee")
    await db.insert(s.organisationMembers).values({ organisationId: org.victim, userId: planted, role: "employee", isDefault: true })
    expect(await signIn(demoRoleEmail("employee", org.victim))).not.toBeNull()
    await actAs("victim@example.com")
    expect((await viewAsDemoRole({ role: "employee" })).ok).toBe(true)
    expect(await signIn(demoRoleEmail("employee", org.victim))).toBeNull()
  })

  it("cannot be created through Add user or demo sign-up", async () => {
    const email = `Preview-Employee-${org.attacker}@Example.com`
    const me = { id: uid.attacker, name: "a", email: "attacker@example.com", role: "admin" } as CurrentUser
    await expect(addMemberWithSignIn(me, org.attacker, { name: "Planted", email, role: "employee", password })).rejects.toThrow(/different email/i)
    expect(demoSignupSchema.safeParse({ name: "Planted", email, password }).success).toBe(false)
    expect(demoSignupSchema.safeParse({ name: "Real", email: "real.person@example.com", password }).success).toBe(true)
  })
})
