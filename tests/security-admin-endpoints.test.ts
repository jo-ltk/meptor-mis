/**
 * Better Auth's /admin/* endpoints authorise by the platform-wide account role only, so src/lib/admin-tenant-guard.ts is the company
 * boundary. The guard must look at exactly the user the endpoint will act on, and at the caller's role in this company. Real sign-ins, real Better Auth handler.
 */
import { PGlite } from "@electric-sql/pglite"
import { eq, sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"

vi.hoisted(() => {
  delete process.env.AUTH_DATABASE_URL
  process.env.BETTER_AUTH_SECRET = "sec-admin-test-secret-sec-admin-test"
  process.env.BETTER_AUTH_URL = "http://localhost:3000"
})
vi.mock("server-only", () => ({}))
vi.mock("@/lib/email", () => ({ EmailNotConfiguredError: class extends Error {}, sendEmail: vi.fn(), sendPasswordResetEmail: vi.fn() }))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { getAuth } from "@/lib/auth"
import type { CurrentUser } from "@/lib/session"
import { addMemberWithSignIn } from "@/lib/team/add-member"
import { ensureTestOrganisation, ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const ORG_A = "aaaaaaaa-0000-4000-8000-000000000001"
const ORG_B = "bbbbbbbb-0000-4000-8000-000000000002"
const PASSWORD = "Original-Password-1"
const STOLEN = "Stolen-Password-99"
let client: PGlite
let db: Db

const auth = (path: string, body: unknown, cookie = "") =>
  getAuth().handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
      body: JSON.stringify(body),
    }),
  )
async function signIn(email: string, password = PASSWORD, organisationId?: string) {
  const r = await auth("/sign-in/email", { email, password })
  if (r.status !== 200) return null
  if (organisationId) await db.execute(sql`update session set active_organisation_id = ${organisationId}::uuid where user_id = (select id from "user" where email = ${email})`)
  return r.headers.getSetCookie().map((c) => c.split(";", 1)[0]).join("; ")
}
const add = (boss: string, org: string, email: string, role: "admin" | "viewer" | "employee" | "owner") =>
  addMemberWithSignIn({ id: boss, name: boss, email: `${boss}@example.com`, role: "admin" } as CurrentUser, org, { name: email, email, role, password: PASSWORD }).then((r) => r.userId)

let ownerB: string, strangerB: string, staffA: string, both: string

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestOrganisation(db, [], { id: ORG_A, name: "Org A", slug: "org-a" })
  await ensureTestOrganisation(db, [], { id: ORG_B, name: "Org B", slug: "org-b" })
  await ensureTestUserWithOrg(db, { id: "root-a", email: "root-a@example.com" }, ORG_A)
  await ensureTestUserWithOrg(db, { id: "root-b", email: "root-b@example.com" }, ORG_B)
  await db.execute(sql`update organisation_members set role = 'owner' where user_id in ('root-a', 'root-b')`)
  await add("root-a", ORG_A, "admin-a@example.com", "admin")
  staffA = await add("root-a", ORG_A, "staff-a@example.com", "employee")
  strangerB = await add("root-b", ORG_B, "stranger-b@example.com", "owner")
  ownerB = await add("root-b", ORG_B, "owner-b@example.com", "owner")
  // The administrator of A is an ordinary viewer in B; "both" is staff in A and an administrator in B.
  await db.execute(sql`insert into organisation_members (organisation_id, user_id, role) select ${ORG_B}::uuid, id, 'viewer' from "user" where email = 'admin-a@example.com'`)
  both = await add("root-b", ORG_B, "both@example.com", "admin")
  await db.execute(sql`insert into organisation_members (organisation_id, user_id, role) values (${ORG_A}::uuid, ${both}, 'employee')`)
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})
beforeEach(async () => {
  await db.execute(sql`delete from session`)
})

describe("admin endpoints over HTTP", () => {
  it("a viewer in Org B who is an administrator elsewhere cannot take over Org B's owner", async () => {
    const cookie = (await signIn("admin-a@example.com", PASSWORD, ORG_B))!
    const r = await auth("/admin/set-user-password", { userId: ownerB, newPassword: STOLEN }, cookie)
    expect(r.status).toBe(403)
    expect(await signIn("owner-b@example.com", STOLEN)).toBeNull()
    expect(await signIn("owner-b@example.com")).not.toBeNull()
  })

  it("an administrator of Org A cannot take over a member whose account also opens Org B", async () => {
    const cookie = (await signIn("admin-a@example.com", PASSWORD, ORG_A))!
    for (const [path, body] of [
      ["/admin/set-user-password", { userId: both, newPassword: STOLEN }],
      ["/admin/update-user", { userId: both, data: { email: "mine@example.com" } }],
      ["/admin/ban-user", { userId: both }],
      ["/admin/remove-user", { userId: both }],
    ] as const)
      // A changed address is refused for everybody (400), before the question of whose account it is.
      expect((await auth(path, body, cookie)).status, path).toBe(path === "/admin/update-user" ? 400 : 403)
    expect(await signIn("both@example.com", STOLEN)).toBeNull()
    expect(await signIn("both@example.com")).not.toBeNull()
  })

  it("cannot be pointed at another company's person by naming two different users in one request", async () => {
    const cookie = (await signIn("admin-a@example.com", PASSWORD, ORG_A))!
    const [me] = await db.select().from(s.user).where(eq(s.user.email, "admin-a@example.com"))
    for (const [path, body] of [
      ["/admin/set-user-password", { newPassword: STOLEN }],
      ["/admin/update-user", { data: { email: "mine@example.com" } }],
      ["/admin/set-role", { role: "viewer" }],
      ["/admin/ban-user", {}],
      ["/admin/impersonate-user", {}],
      ["/admin/remove-user", {}],
    ] as const)
      for (const query of ["userId", "id"])
        for (const userId of [[strangerB], strangerB])
          expect((await auth(`${path}?${query}=${me.id}`, { ...body, userId }, cookie)).status, path).toBeGreaterThanOrEqual(400)
    const read = await getAuth().handler(
      new Request(`http://localhost:3000/api/auth/admin/get-user?id=${strangerB}&userId=${me.id}`, { headers: { cookie } }),
    )
    expect(read.status).toBe(403)
    expect(await signIn("stranger-b@example.com", STOLEN)).toBeNull()
    expect(await signIn("stranger-b@example.com")).not.toBeNull()
  })

  it("still lets an administrator reset the password of their own staff", async () => {
    const cookie = (await signIn("admin-a@example.com", PASSWORD, ORG_A))!
    expect((await auth("/admin/set-user-password", { userId: staffA, newPassword: "Fresh-Password-22" }, cookie)).status).toBe(200)
    expect(await signIn("staff-a@example.com", "Fresh-Password-22")).not.toBeNull()
  })

  it("refuses a visitor who is signed out", async () => {
    expect((await auth("/admin/set-user-password", { userId: strangerB, newPassword: STOLEN })).status).toBe(401)
  })
})
