/**
 * The admin guard under the restricted runtime role, with row level security and the real signed identity, as in production.
 * (Other local tests run as superuser, which skips RLS: a lookup that RLS hides looks fine there and refuses everybody live.)
 */
import fs from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { sql } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, expect, it, vi } from "vitest"

const { KEY, jar } = vi.hoisted(() => {
  delete process.env.AUTH_DATABASE_URL
  const KEY = "ab".repeat(32) // test only
  process.env.BETTER_AUTH_SECRET = "sec-admin-test-secret-sec-admin-test"
  process.env.BETTER_AUTH_URL = "http://localhost:3000"
  process.env.AUTH_SIGNIN_RATE_LIMIT_MAX = "1000"
  process.env.DATABASE_IDENTITY_HMAC_KEY = KEY
  process.env.DATABASE_IDENTITY_KEY_ID = "v1"
  return { KEY, jar: { cookie: "" } }
})
vi.mock("server-only", () => ({}))
// The start-up migrations already ran as the owner in beforeAll.
vi.mock("@/db/bootstrap", async (orig) => ({ ...(await orig<typeof import("@/db/bootstrap")>()), ensureDatabase: async () => {} }))
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, updateTag: () => {}, refresh: () => {} }))
vi.mock("next/headers", () => ({ headers: async () => new Headers({ cookie: jar.cookie }), cookies: async () => ({ get: () => undefined }) }))
vi.mock("@/lib/email", () => ({ EmailNotConfiguredError: class extends Error {}, sendEmail: vi.fn(), sendPasswordResetEmail: vi.fn() }))

import { resetPassword } from "@/app/(app)/dashboard/admin/users/actions"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { getAuth } from "@/lib/auth"
import { demoRoleEmail } from "@/lib/demo-roles"
import type { OrgRole } from "@/lib/organisation-roles"
import type { CurrentUser } from "@/lib/session"
import { addMemberWithSignIn } from "@/lib/team/add-member"
import { ensureTestOrganisation, ensureTestUserWithOrg } from "./helpers/tenant-fixture"

const A = "aaaaaaaa-0000-4000-8000-000000000001"
const B = "bbbbbbbb-0000-4000-8000-000000000002"
const OLD = "Original-Password-1"
const NEW = "Fresh-Password-22"
let client: PGlite
let db: Db
const id: Record<string, string> = {}

const auth = (path: string, body: unknown, cookie = "") =>
  getAuth().handler(
    new Request(`http://localhost:3000/api/auth${path}`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "http://localhost:3000", cookie },
      body: JSON.stringify(body),
    }),
  )
async function signIn(email: string, password = OLD) {
  const r = await auth("/sign-in/email", { email, password })
  return r.status === 200 ? r.headers.getSetCookie().map((c) => c.split(";", 1)[0]).join("; ") : null
}
const executeCount = (res: unknown) => (res as { rows: { n: number }[] }).rows[0].n
const add = async (boss: string, org: string, name: string, role: OrgRole) => {
  const email = `${name}@example.com`
  id[name] = (await addMemberWithSignIn({ id: boss, name: boss, email: `${boss}@example.com`, role: "admin" } as CurrentUser, org, { name, email, role, password: OLD })).userId
}

beforeAll(async () => {
  client = new PGlite()
  await client.exec("CREATE ROLE meptor_app NOLOGIN NOSUPERUSER NOBYPASSRLS")
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestOrganisation(db, [], { id: A, name: "Org A", slug: "org-a" })
  await ensureTestOrganisation(db, [], { id: B, name: "Org B", slug: "org-b" })
  await ensureTestUserWithOrg(db, { id: "root-a", email: "root-a@example.com" }, A)
  await ensureTestUserWithOrg(db, { id: "root-b", email: "root-b@example.com" }, B)
  await db.execute(sql`update organisation_members set role = 'owner'`)
  await add("root-a", A, "boss", "admin")
  await add("root-a", A, "staff", "employee")
  await add("root-a", A, "owner", "owner")
  await add("root-b", B, "both", "owner")
  // Made administrator later, and an owner who created the workspace: their account role stays "employee" / "viewer".
  await add("root-a", A, "promoted", "employee")
  await add("root-a", A, "founder", "viewer")
  await db.execute(sql`update organisation_members set role = 'admin' where user_id = ${id.promoted}`)
  await db.execute(sql`update organisation_members set role = 'owner' where user_id = ${id.founder}`)
  await db.execute(sql`insert into organisation_members (organisation_id, user_id, role) values (${A}::uuid, ${id.both}, 'employee')`)
  id.preview = (await getAuth().api.createUser({ body: { email: demoRoleEmail("manager", A), password: OLD, name: "Preview", role: "manager" } })).user.id
  await db.execute(sql`insert into organisation_members (organisation_id, user_id, role) values (${A}::uuid, ${id.preview}, 'manager')`)

  // The real identity check (skipped on PGlite by the migration), its key, and the restricted role. The sign-in tables belong to a
  // separate database role in production; here they are opened to stand in for it.
  await client.exec(fs.readFileSync("drizzle/0013_verified_identity_recruitment_rls.sql", "utf8").split("$ddl$")[1])
  await client.exec(`
    INSERT INTO identity_verification_keys (key_id, secret) VALUES ('v1', decode('${KEY}', 'hex')) ON CONFLICT (key_id) DO UPDATE SET secret = excluded.secret;
    GRANT USAGE ON SCHEMA public TO meptor_app;
    GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO meptor_app;
    GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO meptor_app;
    ALTER TABLE "user" DISABLE ROW LEVEL SECURITY; ALTER TABLE session DISABLE ROW LEVEL SECURITY;
    ALTER TABLE account DISABLE ROW LEVEL SECURITY; ALTER TABLE verification DISABLE ROW LEVEL SECURITY;
    SET ROLE meptor_app;`)
  jar.cookie = (await signIn("boss@example.com"))!
}, 90_000)
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

it("really runs without superuser rights", async () => {
  const { withUserContext } = await import("@/db/rls")
  const seen = await withUserContext(id.boss, A, (tx) => tx.select({ u: s.organisationMembers.userId }).from(s.organisationMembers))
  expect(seen).toEqual([{ u: id.boss }])
})

it("lets an administrator reset the password of their own staff, from the Team page and over HTTP", async () => {
  expect(await resetPassword({ userId: id.staff, password: NEW })).toEqual({ ok: true, data: true })
  expect(await signIn("staff@example.com", NEW)).not.toBeNull()
  expect((await auth("/admin/set-user-password", { userId: id.staff, newPassword: OLD }, jar.cookie)).status).toBe(200)
})

it("works for an administrator or owner whose account role is not admin, and signs the person out everywhere", async () => {
  const boss = jar.cookie
  try {
    for (const name of ["promoted", "founder"]) {
      expect(await signIn("staff@example.com", name === "promoted" ? OLD : NEW)).not.toBeNull()
      jar.cookie = (await signIn(`${name}@example.com`))!
      expect(await resetPassword({ userId: id.staff, password: name === "promoted" ? NEW : OLD }), name).toEqual({ ok: true, data: true })
      expect(executeCount(await db.execute(sql`select count(*)::int as n from session where user_id = ${id.staff}`))).toBe(0)
      expect(await resetPassword({ userId: id.both, password: NEW }), name).toMatchObject({ ok: false })
    }
    expect(await resetPassword({ userId: id.owner, password: NEW })).toMatchObject({ ok: true }) // an owner may help another owner
    jar.cookie = (await signIn("staff@example.com"))!
    expect(await resetPassword({ userId: id.boss, password: NEW })).toMatchObject({ ok: false })
    jar.cookie = ""
    expect(await resetPassword({ userId: id.staff, password: NEW })).toMatchObject({ ok: false })
  } finally {
    jar.cookie = boss
  }
})

it("says why also when the refusal comes from another bundle's copy of the error class, as in a built server", async () => {
  class APIError extends Error {
    override name = "APIError"
    status = "FORBIDDEN"
  }
  const call = vi.spyOn(getAuth().api, "setMemberPassword").mockRejectedValueOnce(new APIError("The reason."))
  try {
    expect(await resetPassword({ userId: id.staff, password: NEW })).toMatchObject({ ok: false, error: "The reason." })
    expect(call).toHaveBeenCalledOnce()
  } finally {
    call.mockRestore()
  }
})

it("cannot be called over HTTP", async () => {
  for (const path of ["/set-member-password", "/setMemberPassword", "/member-password"])
    expect((await auth(path, { userId: id.staff, newPassword: NEW }, jar.cookie)).status, path).toBe(404)
})

it("refuses an owner, a person who also works elsewhere, a stranger and a preview account, and says why", async () => {
  const refused = async (userId: string) => {
    const r = await resetPassword({ userId, password: NEW })
    return r.ok ? "ALLOWED" : r.error
  }
  expect(await refused(id.owner)).toMatch(/only an organisation owner/i)
  expect(await refused(id.both)).toMatch(/forgot password/i)
  expect(await refused("root-b")).toMatch(/your own organisation/i)
  expect(await refused(id.preview)).toMatch(/your own organisation/i)
  expect(await signIn("both@example.com", NEW)).toBeNull()
})
