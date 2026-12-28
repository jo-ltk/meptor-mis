/** app_list_organisation_members (migration 0051): verified administrators can list members only in their active organisation. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db, type Tx } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import { rowsOf } from "@/db/rows"
import * as s from "@/db/schema"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"
import { changeMemberRole, listTeam, prepareActivation, removeMember } from "@/lib/team/service"

const OTHER_ORG_ID = "00000000-0000-0000-0000-0000000000b3"
let client: PGlite
let db: Db

async function listAs(claims: { sub: string; org_id: string } | null, organisationId = TEST_ORG_ID) {
  return db.transaction(async (tx) => {
    if (claims) {
      await tx.execute(sql`SELECT set_config('app.test_verified_claims', ${JSON.stringify(claims)}, true)`)
    }
    return listTeam(tx, organisationId)
  })
}

async function operationAs<T>(claims: { sub: string; org_id: string }, run: (tx: Tx) => Promise<T>) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`SELECT set_config('app.test_verified_claims', ${JSON.stringify(claims)}, true)`)
    return run(tx)
  })
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.execute(sql`
    CREATE OR REPLACE FUNCTION public.app_verified_claims() RETURNS jsonb
    LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, public
    AS $$ SELECT NULLIF(current_setting('app.test_verified_claims', true), '')::jsonb $$
  `)
  await ensureTestUserWithOrg(db, { id: "team_list_owner", role: "admin" })
  await db.update(s.organisationMembers).set({ role: "owner" }).where(sql`${s.organisationMembers.userId} = 'team_list_owner'`)
  await ensureTestUserWithOrg(db, { id: "team_list_admin", role: "admin" })
  await ensureTestUserWithOrg(db, { id: "team_list_viewer", role: "viewer" })
  await ensureTestOrganisation(db, [], { id: OTHER_ORG_ID, name: "Other Team Org", slug: "team-list-other" })
  await ensureTestUserWithOrg(db, { id: "team_list_other_admin", role: "admin" }, OTHER_ORG_ID)
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("listing organisation team members through the restricted runtime boundary", () => {
  it("fails closed without verified identity and for a non-administrator", async () => {
    expect((await listAs(null)).members).toEqual([])
    expect((await listAs({ sub: "team_list_viewer", org_id: TEST_ORG_ID })).members).toEqual([])
  })

  it("returns only members of the verified active organisation to owners and administrators", async () => {
    const ownerList = await listAs({ sub: "team_list_owner", org_id: TEST_ORG_ID })
    expect(ownerList.members.map((row) => row.userId).sort()).toEqual(["team_list_admin", "team_list_owner", "team_list_viewer"])
    expect(ownerList.members.find((row) => row.userId === "team_list_viewer")).toMatchObject({
      email: "team_list_viewer@test.local",
      role: "viewer",
      active: true,
    })
    expect((await listAs({ sub: "team_list_admin", org_id: TEST_ORG_ID })).members).toHaveLength(3)
    expect((await listAs({ sub: "team_list_owner", org_id: TEST_ORG_ID }, OTHER_ORG_ID)).members).toEqual([])
    await db.update(s.user).set({ banned: true }).where(sql`${s.user.id} = 'team_list_owner'`)
    expect((await listAs({ sub: "team_list_owner", org_id: TEST_ORG_ID })).members).toEqual([])
    await db.update(s.user).set({ banned: false }).where(sql`${s.user.id} = 'team_list_owner'`)
  })

  it("authorizes membership mutations only for administrators in the verified active organisation", async () => {
    const members = (await listAs({ sub: "team_list_owner", org_id: TEST_ORG_ID })).members
    const admin = members.find((member) => member.userId === "team_list_admin")
    const viewer = members.find((member) => member.userId === "team_list_viewer")
    if (!admin || !viewer) throw new Error("Expected fixture team members were not listed.")

    const changed = await operationAs({ sub: "team_list_owner", org_id: TEST_ORG_ID }, (tx) =>
      changeMemberRole(tx, admin!.memberId, "manager"),
    )
    expect(changed).toMatchObject({ ok: true, userId: "team_list_admin", previousRole: "admin" })

    const denied = await operationAs({ sub: "team_list_viewer", org_id: TEST_ORG_ID }, (tx) =>
      changeMemberRole(tx, admin!.memberId, "employee"),
    )
    expect(denied).toMatchObject({ ok: false, status: 403 })

    const activation = await operationAs({ sub: "team_list_owner", org_id: TEST_ORG_ID }, (tx) =>
      prepareActivation(tx, admin!.memberId, false),
    )
    expect(activation).toMatchObject({ ok: true, userId: "team_list_admin", role: "manager", wasActive: true })

    const removed = await operationAs({ sub: "team_list_owner", org_id: TEST_ORG_ID }, (tx) =>
      removeMember(tx, TEST_ORG_ID, viewer!.memberId),
    )
    expect(removed).toMatchObject({ ok: true, userId: "team_list_viewer", role: "viewer" })

    const wrongOrg = await operationAs({ sub: "team_list_owner", org_id: OTHER_ORG_ID }, (tx) =>
      removeMember(tx, OTHER_ORG_ID, admin!.memberId),
    )
    expect(wrongOrg).toMatchObject({ ok: false, status: 403 })
  })

  it("does not grant PUBLIC execute permission", async () => {
    const result = await db.execute(sql`
      SELECT has_function_privilege('public', 'public.app_list_organisation_members(uuid, text)', 'EXECUTE') AS list_public_exec,
             has_function_privilege('public', 'public.app_manage_organisation_member(uuid, text, text)', 'EXECUTE') AS manage_public_exec
    `)
    expect(rowsOf<{ list_public_exec: boolean; manage_public_exec: boolean }>(result)[0]).toEqual({
      list_public_exec: false,
      manage_public_exec: false,
    })
  })
})
