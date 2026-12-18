/** app_add_organisation_member (migration 0048): who may add a person straight into an organisation. Real migrations on in-memory PGlite. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const ORG_B = "00000000-0000-0000-0000-0000000000b2"
let client: PGlite
let db: Db

const add = (actor: string, user: string, role: string, org = TEST_ORG_ID) =>
  db.execute(sql`SELECT public.app_add_organisation_member(${actor}, ${org}::uuid, ${user}, ${role}) AS id`)
const newUser = (id: string) =>
  db
    .insert(s.user)
    .values({ id, name: id, email: `${id}@test.local`, emailVerified: true, role: "viewer" })
    .onConflictDoNothing()
const membership = async (user: string, org = TEST_ORG_ID) =>
  (
    await db
      .select({ role: s.organisationMembers.role, isDefault: s.organisationMembers.isDefault })
      .from(s.organisationMembers)
      .where(and(eq(s.organisationMembers.userId, user), eq(s.organisationMembers.organisationId, org)))
  )[0]

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "am_owner", role: "admin" })
  await db.update(s.organisationMembers).set({ role: "owner" }).where(eq(s.organisationMembers.userId, "am_owner"))
  await ensureTestUserWithOrg(db, { id: "am_admin", role: "admin" })
  await ensureTestUserWithOrg(db, { id: "am_manager", role: "manager" })
  await ensureTestOrganisation(db, [], { id: ORG_B, name: "Organisation B", slug: "am-org-b" })
  await ensureTestUserWithOrg(db, { id: "am_b_admin", role: "admin" }, ORG_B)
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("adding a person straight into an organisation", () => {
  it("an administrator adds a new sign-in with the chosen role; it becomes their default organisation", async () => {
    await newUser("am_new_employee")
    await add("am_admin", "am_new_employee", "employee")
    expect(await membership("am_new_employee")).toEqual({ role: "employee", isDefault: true })
  })

  it("an owner may add another owner; an administrator may not", async () => {
    await newUser("am_new_owner")
    await expect(add("am_admin", "am_new_owner", "owner")).rejects.toThrow()
    await add("am_owner", "am_new_owner", "owner")
    expect(await membership("am_new_owner")).toMatchObject({ role: "owner" })
  })

  it("a manager, a non-member or another organisation's administrator cannot add people", async () => {
    await newUser("am_target")
    await expect(add("am_manager", "am_target", "viewer")).rejects.toThrow()
    await expect(add("am_nobody", "am_target", "viewer")).rejects.toThrow()
    await expect(add("am_b_admin", "am_target", "viewer")).rejects.toThrow()
    expect(await membership("am_target")).toBeUndefined()
  })

  it("refuses an unknown role, an unknown user and someone who is already a member", async () => {
    await newUser("am_twice")
    await expect(add("am_admin", "am_twice", "superuser")).rejects.toThrow()
    await expect(add("am_admin", "am_missing_user", "viewer")).rejects.toThrow()
    await add("am_admin", "am_twice", "viewer")
    await expect(add("am_admin", "am_twice", "manager")).rejects.toThrow()
    expect(await membership("am_twice")).toMatchObject({ role: "viewer" })
  })

  it("a banned administrator cannot add people", async () => {
    await ensureTestUserWithOrg(db, { id: "am_banned_admin", role: "admin" })
    await db.update(s.user).set({ banned: true }).where(eq(s.user.id, "am_banned_admin"))
    await newUser("am_after_ban")
    await expect(add("am_banned_admin", "am_after_ban", "viewer")).rejects.toThrow()
  })
})
