/**
 * Code deployed ahead of migrations 0052/0053 must not crash the Vacancies or Team pages.
 * Simulates a production database still behind those migrations by dropping the 0052 tables and
 * the 0053 functions after a full migration run, then proves the page data loads with graceful
 * fallbacks, and that docs/production/APPLY-0052-0055.sql restores the schema idempotently.
 */
import { createHash } from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { candidateRecruitment, employerRecruitment, vacanciesPageData } from "@/lib/recruitment/service"
import { changeMemberRole, listTeam, reissueInvitation } from "@/lib/team/service"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
let employerId = ""
let candidateId = ""
let memberId = ""
let invitationId = ""

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: "behind-admin", name: "Behind Admin", email: "behind-admin@example.com", role: "admin" })
  await ensureTestUserWithOrg(db, { id: "behind-member", name: "Behind Member", email: "behind-member@example.com", role: "employee" })
  await ensureTestOrganisation(db, [])
  const [member] = await db.select().from(s.organisationMembers).where(eq(s.organisationMembers.userId, "behind-member"))
  memberId = member.id
  const [invitation] = await db
    .insert(s.organisationInvitations)
    .values({
      organisationId: TEST_ORG_ID,
      email: "behind-member@example.com",
      role: "employee",
      tokenHash: "behind-token-hash",
      invitedByUserId: "behind-admin",
      status: "pending",
      expiresAt: new Date(Date.now() + 86_400_000),
    })
    .returning()
  invitationId = invitation.id
  for (const [leadType, name] of [
    ["employer", "Behind Hospital"],
    ["candidate", "Behind Nurse"],
  ] as const) {
    const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, leadType)).limit(1)
    const [lead] = await db
      .insert(s.leads)
      .values({ organisationId: TEST_ORG_ID, leadType, name, enquiryDate: "2026-12-01", stageId: stage.id })
      .returning()
    if (leadType === "employer") employerId = lead.id
    else candidateId = lead.id
  }

  // Simulate production behind 0052/0053 (and their journal rows, as if never applied).
  await client.exec(`
    DROP TABLE public.candidate_submissions;
    DROP TABLE public.vacancies;
    DROP FUNCTION public.app_list_organisation_members(uuid, text);
    DROP FUNCTION public.app_manage_organisation_member(uuid, text, text);
    DELETE FROM drizzle.__drizzle_migrations
     WHERE created_at IN (1796400000019, 1796400000020, 1796400000021, 1796400000022);
  `)
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("database behind migrations 0052/0053", () => {
  it("vacancies page data loads employers with a friendly empty state instead of crashing", async () => {
    // Inside a transaction, like the page: a raised undefined_table would poison the whole tx.
    const data = await db.transaction((tx) => vacanciesPageData(tx, TEST_ORG_ID))
    expect(data.schemaMissing).toBe(true)
    expect(data.vacancies).toEqual([])
    expect(data.employers.map((e) => e.name)).toContain("Behind Hospital")
  })

  it("candidate/employer detail data degrades to empty instead of crashing", async () => {
    const candidate = await db.transaction((tx) => candidateRecruitment(tx, TEST_ORG_ID, candidateId))
    expect(candidate).toMatchObject({ schemaMissing: true, submissions: [], openVacancies: [], suggestions: [] })
    expect(candidate.employers.map((e) => e.name)).toContain("Behind Hospital")
    const employer = await db.transaction((tx) => employerRecruitment(tx, TEST_ORG_ID, employerId))
    expect(employer).toEqual({ vacancies: [], submissions: [], schemaMissing: true, schemaStatus: "missing" })
  })

  it("team list falls back to a direct org-scoped member query", async () => {
    const team = await db.transaction((tx) => listTeam(tx, TEST_ORG_ID))
    expect(team.schemaMissing).toBe(true)
    expect(team.members.map((m) => m.email).sort()).toEqual(["behind-admin@example.com", "behind-member@example.com"])
    expect(team.members.find((m) => m.userId === "behind-member")).toMatchObject({ role: "employee", active: true })
    expect(team.invitations).toHaveLength(1)
  })

  it("team changes and invitation resend refuse friendly instead of crashing", async () => {
    const outcome = await db.transaction((tx) => changeMemberRole(tx, memberId, "manager"))
    expect(outcome.ok).toBe(false)
    if (!outcome.ok) expect(outcome.error).toMatch(/database update is still pending/)
    const resent = await db.transaction((tx) => reissueInvitation(tx, TEST_ORG_ID, invitationId, "new-hash", "owner"))
    expect(resent).toMatchObject({ ok: false, status: 409 })
  })

  it("APPLY-0052-0055.sql restores the schema, is idempotent, and records the journal", async () => {
    const apply = fs.readFileSync(path.join(process.cwd(), "docs/production/APPLY-0052-0055.sql"), "utf8")
    // The journal hashes in the script must match the migration files exactly (no drift).
    for (const file of [
      "0052_recruitment_vacancies_submissions.sql",
      "0053_org_team_members_listing.sql",
      "0054_hot_path_indexes.sql",
      "0055_organisation_settings_write_rls.sql",
    ]) {
      const hash = createHash("sha256")
        .update(fs.readFileSync(path.join(process.cwd(), "drizzle", file), "utf8").replace(/\r\n/g, "\n"))
        .digest("hex")
      expect(apply).toContain(hash)
    }
    await client.exec(apply)
    await client.exec(apply) // second run: no error, no change
    const check = await client.query<{ tables: boolean; functions: boolean; journal: number }>(`
      SELECT to_regclass('public.vacancies') IS NOT NULL
         AND to_regclass('public.candidate_submissions') IS NOT NULL AS tables,
             to_regprocedure('public.app_list_organisation_members(uuid, text)') IS NOT NULL
         AND to_regprocedure('public.app_manage_organisation_member(uuid, text, text)') IS NOT NULL AS functions,
             (SELECT count(*)::int FROM drizzle.__drizzle_migrations
               WHERE created_at IN (1796400000019, 1796400000020, 1796400000021, 1796400000022)) AS journal
    `)
    expect(check.rows[0]).toEqual({ tables: true, functions: true, journal: 4 })
    const data = await db.transaction((tx) => vacanciesPageData(tx, TEST_ORG_ID))
    expect(data.schemaMissing).toBe(false)
    const team = await db.transaction((tx) => listTeam(tx, TEST_ORG_ID))
    expect(team.schemaMissing).toBe(false)
  })
})
