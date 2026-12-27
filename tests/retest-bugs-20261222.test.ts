/** Regressions for the retest report of 2026-12-22. The browser side is in e2e/retest-bugs.spec.ts. */
import { createHash } from "node:crypto"
import { readFileSync } from "node:fs"
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq, sql } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const { user } = vi.hoisted(() => ({ user: { id: "rt-admin", name: "Admin", email: "rt-admin@example.com", role: "admin" } }))
vi.mock("@/lib/session", () => {
  class PermissionError extends Error {}
  class SessionEndedError extends PermissionError {}
  return {
    PermissionError,
    SessionEndedError,
    getCurrentUser: async () => user,
    getRequestUser: () => undefined,
    withRequestUser: async (_u: unknown, fn: () => Promise<unknown>) => fn(),
    requirePermission: async () => user,
  }
})
vi.mock("server-only", () => ({}))

import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import { withUserContext } from "@/db/rls"
import * as s from "@/db/schema"
import { dateProblem } from "@/components/form/form-kit"
import { addFollowUp, createCompany, createEnquiry, enquiryDetail } from "@/lib/business-development/service"
import { heuristicFields } from "@/lib/cv-autofill/heuristic"
import { addDays, today } from "@/lib/dates"
import { renameOrganisation } from "@/lib/organisation-context"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

const ORG_B = "00000000-0000-0000-0000-0000000000b2"
let client: PGlite
let db: Db

beforeAll(async () => {
  client = new PGlite()
  db = drizzle(client, { schema: s }) as unknown as Db
  // Before the migrations, like production: their grants and policies name this role.
  await client.exec("CREATE ROLE meptor_app NOLOGIN")
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  setDbForTests(db)
  await ensureTestUserWithOrg(db, { id: user.id, name: user.name, email: user.email, role: "admin" })
  await ensureTestUserWithOrg(db, { id: "rt-manager", role: "manager" })
  await ensureTestOrganisation(db, [], { id: ORG_B, name: "Organisation B", slug: "rt-org-b" })
  // Migrations switch identity off on PGlite (0013). Read the token's claims here (unsigned: this test is about the
  // policies, not the signature) so the real policies and grants apply to the restricted role.
  await client.exec(`CREATE OR REPLACE FUNCTION public.app_verified_claims() RETURNS jsonb LANGUAGE sql STABLE SECURITY DEFINER AS $f$
    SELECT convert_from(decode(rpad(p, (length(p) + 3) / 4 * 4, '='), 'base64'), 'UTF8')::jsonb
    FROM translate(split_part(nullif(current_setting('app.identity_token', true), ''), '.', 2), '-_', '+/') p $f$`)
  await client.exec("GRANT USAGE ON SCHEMA public TO meptor_app; GRANT SELECT ON ALL TABLES IN SCHEMA public TO meptor_app")
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("saving the organisation profile under row-level security", () => {
  const nameOf = async (id: string) => (await db.select().from(s.organisations).where(eq(s.organisations.id, id)))[0].name
  /** As the restricted production role, unlike the other tests on this in-memory database. */
  const asApp = async <T>(userId: string, fn: Parameters<typeof withUserContext<T>>[2]) => {
    await client.exec("SET ROLE meptor_app")
    try {
      return await withUserContext(userId, TEST_ORG_ID, fn)
    } finally {
      await client.exec("RESET ROLE")
    }
  }

  it("an administrator renames their own organisation, and nothing else about it", async () => {
    expect(await asApp(user.id, (tx) => renameOrganisation(tx, TEST_ORG_ID, "Renamed Ltd"))).toBe(true)
    expect(await nameOf(TEST_ORG_ID)).toBe("Renamed Ltd")
    expect(await asApp(user.id, (tx) => renameOrganisation(tx, ORG_B, "Taken over"))).toBe(false)
    expect(await nameOf(ORG_B)).toBe("Organisation B")
    await expect(asApp(user.id, (tx) => tx.execute(sql`UPDATE organisations SET status = 'suspended'`))).rejects.toThrow()
  })

  it("a manager cannot", async () => {
    expect(await asApp("rt-manager", (tx) => renameOrganisation(tx, TEST_ORG_ID, "By manager"))).toBe(false)
    expect(await nameOf(TEST_ORG_ID)).toBe("Renamed Ltd")
  })

  it("before migration 0062 an unchanged name does not stop the save; a changed one is reported", async () => {
    await client.exec(`ALTER POLICY "organisations_admin_update" ON organisations USING (false)`)
    expect(await asApp(user.id, (tx) => renameOrganisation(tx, TEST_ORG_ID, "Renamed Ltd"))).toBe(true)
    expect(await asApp(user.id, (tx) => renameOrganisation(tx, TEST_ORG_ID, "Another"))).toBe(false)
  })

  it("APPLY-0062.sql can be run by hand, twice, and restores the permission", async () => {
    const apply = readFileSync("docs/production/APPLY-0062.sql", "utf8")
    const hash = createHash("sha256").update(readFileSync("drizzle/0062_organisation_name_write_rls.sql")).digest("hex")
    expect(apply).toContain(hash)
    await client.exec(apply)
    await client.exec(apply)
    expect(await asApp(user.id, (tx) => renameOrganisation(tx, TEST_ORG_ID, "After apply"))).toBe(true)
  })
})

describe("enquiries and follow-ups", () => {
  it("refuses an enquiry dated in the future", async () => {
    const { company } = await createCompany({ name: "Future Co" })
    const add = (enquiryDate: string) => createEnquiry({ companyId: company.id, enquiryDate, description: "x" })
    await expect(add(addDays(today(), 1))).rejects.toThrow("Enquiry date can't be in the future.")
    await expect(add(today())).resolves.toMatchObject({ status: "New" })
  })

  it("a follow-up sent again by the same form is recorded once; a new one is still recorded", async () => {
    const { company } = await createCompany({ name: "Follow Co" })
    const enquiry = await createEnquiry({ companyId: company.id, enquiryDate: today(), description: "x" })
    const save = (submissionKey: string, submissionAttempt: number) =>
      addFollowUp({ enquiryId: enquiry.id, actualDate: today(), outcome: "Connected", notes: "Spoke", submissionKey, submissionAttempt })
    const first = await save("k1", 1)
    expect((await save("k1", 2)).id).toBe(first.id)
    expect((await enquiryDetail(enquiry.id))!.followUps).toHaveLength(1)
    expect((await save("k2", 1)).attemptNumber).toBe(2)
    // The second request of a double click can also arrive first.
    const early = await save("k3", 2)
    expect((await save("k3", 1)).id).toBe(early.id)
  })
})

describe("date field message", () => {
  it.each([
    ["31/12/2099", "Date can't be in the future."],
    ["01012000", "Date can't be before 01/01/2020."],
    ["31/02/2025", "Enter a complete date, like 15/12/2026."],
    ["12/", "Enter a complete date, like 15/12/2026."],
  ])("%s", (text, message) => expect(dateProblem(text, "Date", "2020-01-01", today())).toBe(message))
})

describe("CV auto-fill without AI", () => {
  it("takes labelled details as written", () => {
    const { fields } = heuristicFields(
      "CURRICULUM VITAE\nFull Name: QA Candidate 22\nRole applied for: Backend Wizard\nMobile: +91 98470 43210\nEmail: qa22@example.com\nCurrent Location: Aluva\nExperience: 4 years\nSkills: Node.js, SQL",
    )
    expect(fields).toMatchObject({ name: "QA Candidate 22", jobRole: "Backend Wizard", location: "Aluva", email: "qa22@example.com" })
    expect(fields.notes).toContain("Experience: 4 years")
    expect(fields.notes).toContain("Skills: Node.js, SQL")
  })
  it("reads a name that shares its line with the job", () => {
    expect(heuristicFields("Asha Menon - Staff Nurse\nKochi, Kerala\nasha@example.com").fields).toMatchObject({ name: "Asha Menon" })
  })
  it("does not take a sentence for a labelled value", () => {
    const { fields } = heuristicFields("Asha Menon\nCustomer service experience in a busy place\nThe position was demanding\nasha@example.com")
    expect(fields).toMatchObject({ name: "Asha Menon", location: null, jobRole: null })
  })
})
