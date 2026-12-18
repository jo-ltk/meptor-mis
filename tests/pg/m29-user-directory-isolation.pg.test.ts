import { randomUUID } from "node:crypto"
import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import * as s from "@/db/schema"
import { appUrl, authUrl, ensureVerified, ownerClient } from "./env"

let getAuthDb: typeof import("@/db").getAuthDb
let getDb: typeof import("@/db").getDb
let closeDb: typeof import("@/db").closeDb
let withUserContext: typeof import("@/db/rls").withUserContext
let createOrganisationForUser: typeof import("@/lib/organisation-context").createOrganisationForUser
let isMemberOfOrganisation: typeof import("@/lib/admin-tenant-guard").isMemberOfOrganisation

/**
 * Milestone 3 security regression: the "user" table was readable in full by every signed-in role (policy user_directory_select),
 * so the administrator of one organisation could list people of every other organisation. Real PostgreSQL, restricted roles.
 */
describe("M3 user directory is tenant scoped (real PostgreSQL, restricted role)", () => {
  const a = `m29_a_${randomUUID()}`
  const a2 = `m29_a2_${randomUUID()}`
  const b = `m29_b_${randomUUID()}`
  const loner = `m29_loner_${randomUUID()}`
  const run = randomUUID().slice(0, 8)
  let orgA = ""
  let orgB = ""
  let owner: ReturnType<typeof ownerClient>

  beforeAll(async () => {
    await ensureVerified()
    process.env.DATABASE_URL = appUrl
    process.env.AUTH_DATABASE_URL = authUrl
    ;({ getAuthDb, getDb, closeDb } = await import("@/db"))
    ;({ withUserContext } = await import("@/db/rls"))
    ;({ createOrganisationForUser } = await import("@/lib/organisation-context"))
    ;({ isMemberOfOrganisation } = await import("@/lib/admin-tenant-guard"))
    const now = new Date()
    await getAuthDb()
      .insert(s.user)
      .values(
        [a, a2, b, loner].map((id) => ({
          id,
          name: id,
          email: `${id}@example.com`,
          emailVerified: true,
          role: "admin",
          createdAt: now,
          updatedAt: now,
        })),
      )
    owner = ownerClient(1)
    const hex = process.env.DATABASE_IDENTITY_HMAC_KEY
    if (!hex) throw new Error("DATABASE_IDENTITY_HMAC_KEY is required for PostgreSQL tests.")
    await owner`INSERT INTO identity_verification_keys (key_id, secret) VALUES ('v1', ${Buffer.from(hex, "hex")}) ON CONFLICT (key_id) DO UPDATE SET secret = excluded.secret`
    orgA = (await createOrganisationForUser({ userId: a, name: "M29 A", slug: `m29-a-${run}` })).organisationId
    orgB = (await createOrganisationForUser({ userId: b, name: "M29 B", slug: `m29-b-${run}` })).organisationId
    await owner`INSERT INTO organisation_members (organisation_id, user_id, role, is_default) VALUES (${orgA}, ${a2}, 'employee', true)`
  })

  afterAll(async () => {
    for (const o of [orgA, orgB].filter(Boolean)) {
      for (const t of ["settings", "audit_logs"])
        await owner.unsafe(`DELETE FROM ${t} WHERE organisation_id = $1`, [o]).catch(() => undefined)
      await owner`DELETE FROM organisations WHERE id = ${o}`.catch(() => undefined)
    }
    for (const id of [a, a2, b, loner])
      await getAuthDb()
        .delete(s.user)
        .where(eq(s.user.id, id))
        .catch(() => undefined)
    await owner.end({ timeout: 5 })
    await closeDb()
  })

  const visible = (userId: string, org: string) =>
    withUserContext(userId, org, async (tx) => {
      const rows = await tx
        .select({ id: s.user.id })
        .from(s.user)
        .where(
          sql`${s.user.id} in (${sql.join(
            [a, a2, b, loner].map((x) => sql`${x}`),
            sql`, `,
          )})`,
        )
      return rows.map((r) => r.id).sort()
    })

  it("an administrator sees themself and members of the active organisation only", async () => {
    expect(await visible(a, orgA)).toEqual([a, a2].sort())
    expect(await visible(b, orgB)).toEqual([b])
  })

  it("an administrator of one organisation cannot read a user of another organisation by id", async () => {
    const rows = await withUserContext(a, orgA, (tx) =>
      tx.select({ id: s.user.id, email: s.user.email }).from(s.user).where(eq(s.user.id, b)),
    )
    expect(rows).toEqual([])
  })

  it("users without any membership are not listed to tenant administrators", async () => {
    expect(await visible(a, orgA)).not.toContain(loner)
  })

  it("app_is_org_member answers membership only for the named organisation", async () => {
    expect(await isMemberOfOrganisation(a2, orgA)).toBe(true)
    expect(await isMemberOfOrganisation(a2, orgB)).toBe(false)
    expect(await isMemberOfOrganisation(b, orgA)).toBe(false)
    expect(await isMemberOfOrganisation(loner, orgA)).toBe(false)
  })

  it("the helper is not executable by PUBLIC", async () => {
    const [row] = await owner`SELECT has_function_privilege('public', 'public.app_is_org_member(text, uuid)', 'EXECUTE') AS pub`
    expect(row.pub).toBe(false)
  })

  it("the runtime role cannot read the whole table through the helper path either (still no membership list)", async () => {
    const rows = await getDb().execute(sql`SELECT count(*)::int AS n FROM organisation_members`)
    const n = (Array.isArray(rows) ? rows : (rows as unknown as { rows: { n: number }[] }).rows)[0] as unknown as { n: number }
    expect(n.n).toBe(0) // no verified identity: fail closed
  })
})
