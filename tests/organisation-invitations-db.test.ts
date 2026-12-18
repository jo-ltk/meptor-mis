/** Invitation duplicate protection (migration 0041) and acceptance membership/role. Real migrations on in-memory PGlite. */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { createOrganisationInvitation } from "@/lib/organisation-invitations"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const ADMIN = "inv_admin"
let n = 0
const input = (email: string, over: Partial<Parameters<typeof createOrganisationInvitation>[1]> = {}) => ({
  organisationId: TEST_ORG_ID,
  invitedByUserId: ADMIN,
  email,
  role: "viewer" as const,
  tokenHash: `hash-${++n}-${Math.random()}`,
  ...over,
})
const pendingCount = async (email: string) =>
  (
    await db
      .select()
      .from(s.organisationInvitations)
      .where(and(eq(s.organisationInvitations.email, email), eq(s.organisationInvitations.status, "pending")))
  ).length

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: ADMIN, email: "inv-admin@example.com", role: "admin" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("organisation invitations: database-level duplicate protection", () => {
  it("rejects a second pending invitation for the same e-mail (case-insensitive) at the database", async () => {
    await db.insert(s.organisationInvitations).values({
      organisationId: TEST_ORG_ID,
      email: "dup@example.com",
      role: "viewer",
      tokenHash: "t-a",
      invitedByUserId: ADMIN,
      expiresAt: new Date(Date.now() + 1e6),
    })
    await expect(
      db.insert(s.organisationInvitations).values({
        organisationId: TEST_ORG_ID,
        email: "DUP@example.com",
        role: "viewer",
        tokenHash: "t-b",
        invitedByUserId: ADMIN,
        expiresAt: new Date(Date.now() + 1e6),
      }),
    ).rejects.toThrow()
  })

  it("lets exactly one of several concurrent requests create the invitation; the rest get a conflict", async () => {
    const results = await Promise.all(Array.from({ length: 5 }, () => createOrganisationInvitation(db, input("race@example.com"))))
    expect(results.filter((r) => "created" in r)).toHaveLength(1)
    expect(results.filter((r) => "conflict" in r)).toHaveLength(4)
    expect(await pendingCount("race@example.com")).toBe(1)
  })

  it("allows a new invitation after the previous one was revoked or expired", async () => {
    const first = await createOrganisationInvitation(db, input("again@example.com"))
    expect("created" in first).toBe(true)
    await db.update(s.organisationInvitations).set({ status: "revoked" }).where(eq(s.organisationInvitations.email, "again@example.com"))
    expect("created" in (await createOrganisationInvitation(db, input("again@example.com")))).toBe(true)
    // An expired invitation is still "pending" in the table and must not block a fresh one.
    await db
      .update(s.organisationInvitations)
      .set({ expiresAt: new Date(Date.now() - 1000) })
      .where(and(eq(s.organisationInvitations.email, "again@example.com"), eq(s.organisationInvitations.status, "pending")))
    expect("created" in (await createOrganisationInvitation(db, input("again@example.com")))).toBe(true)
    expect(await pendingCount("again@example.com")).toBe(1)
  })

  it("refuses to invite someone who is already a member", async () => {
    const r = await createOrganisationInvitation(db, input("inv-admin@example.com"))
    expect(r).toMatchObject({ conflict: expect.stringContaining("already a member") })
  })
})

describe("organisation invitations: acceptance", () => {
  it("creates the membership with the invited role, once, only for the invited e-mail", async () => {
    await db.insert(s.user).values([
      { id: "inv_new", name: "New", email: "new-person@example.com", emailVerified: true, role: "viewer" },
      { id: "inv_other", name: "Other", email: "other@example.com", emailVerified: true, role: "viewer" },
    ])
    const made = await createOrganisationInvitation(db, input("new-person@example.com", { role: "manager", tokenHash: "accept-hash" }))
    expect("created" in made).toBe(true)
    const run = async (userId: string) => {
      const res = await db.execute(sql`SELECT organisation_id, role FROM public.app_accept_invitation(${userId}, ${"accept-hash"})`)
      return (Array.isArray(res) ? res : ((res as unknown as { rows: unknown[] }).rows ?? [])) as {
        organisation_id: string
        role: string
      }[]
    }
    expect(await run("inv_other")).toHaveLength(0) // wrong person
    const ok = await run("inv_new")
    expect(ok).toEqual([{ organisation_id: TEST_ORG_ID, role: "manager" }])
    const [member] = await db
      .select()
      .from(s.organisationMembers)
      .where(and(eq(s.organisationMembers.userId, "inv_new"), eq(s.organisationMembers.organisationId, TEST_ORG_ID)))
    expect(member.role).toBe("manager")
    expect(await run("inv_new")).toHaveLength(0) // single use
  })
})
