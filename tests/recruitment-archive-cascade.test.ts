/**
 * Employer archive cascade (TEST6 #4): archiving an employer must not leave its vacancies "open", a restore reopens exactly
 * the vacancies the archive closed, and a vacancy can be closed/reopened on its own. In-memory PostgreSQL, all migrations.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { and, eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  candidateRecruitment,
  closeVacanciesOfEmployer,
  employerRecruitment,
  listVacancies,
  reopenVacanciesOfEmployer,
  saveVacancy,
  setVacancyStatus,
  vacanciesPageData,
} from "@/lib/recruitment/service"
import { isStaleConnectionError, withStaleConnectionRetry } from "@/lib/db-retry"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const actor = { id: "cascade-admin", email: "cascade-admin@example.com" }
let employerId = ""
let candidateId = ""
let openA = ""
let openB = ""
let closedBefore = ""

async function makeLead(leadType: string, name: string, patch: Partial<typeof s.leads.$inferInsert> = {}) {
  const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, leadType)).limit(1)
  const [row] = await db
    .insert(s.leads)
    .values({ organisationId: TEST_ORG_ID, leadType, name, enquiryDate: "2026-12-01", stageId: stage.id, ...patch })
    .returning()
  return row.id
}

const vacancy = (title: string, status: "open" | "closed" = "open") =>
  saveVacancy(db, TEST_ORG_ID, actor, {
    employerLeadId: employerId,
    title,
    positions: 2,
    location: "Kochi",
    status,
    requirements: "",
    openedDate: "2026-12-02",
    closedDate: status === "closed" ? "2026-12-03" : "",
  })

const statusOf = async (id: string) => (await db.select().from(s.vacancies).where(eq(s.vacancies.id, id)))[0]

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: actor.id, name: "Cascade Admin", email: actor.email, role: "admin" })
  employerId = await makeLead("employer", "Harbour Hospital", { location: "Kochi" })
  candidateId = await makeLead("candidate", "Staff Nurse Candidate", { jobRole: "Staff Nurse", location: "Kochi" })
  openA = (await vacancy("Staff Nurse")).id
  openB = (await vacancy("ICU Nurse")).id
  closedBefore = (await vacancy("Ward Assistant", "closed")).id
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("employer archive cascade", () => {
  it("closes only the employer's open vacancies, audits each, and records which ones", async () => {
    const closed = await closeVacanciesOfEmployer(db, TEST_ORG_ID, actor, employerId, "Client left")
    expect(closed.sort()).toEqual([openA, openB].sort())
    for (const id of [openA, openB]) {
      const v = await statusOf(id)
      expect(v.status).toBe("closed")
      expect(v.closedDate! >= v.openedDate).toBe(true)
    }
    expect((await statusOf(closedBefore)).closedDate).toBe("2026-12-03")
    const audits = await db
      .select()
      .from(s.auditLogs)
      .where(and(eq(s.auditLogs.action, "vacancy.close"), eq(s.auditLogs.entity, "vacancy")))
    expect(audits.filter((a) => (a.details as { cause?: string }).cause === "employer_archived")).toHaveLength(2)
  })

  it("an archived employer's vacancies read as closed everywhere, even one left open by an older archive", async () => {
    // Simulate an archive made before the cascade existed: the employer archived with one vacancy still stored as open.
    await db.update(s.vacancies).set({ status: "open", closedDate: null }).where(eq(s.vacancies.id, openA))
    await db.update(s.leads).set({ archivedAt: new Date(), archiveReason: "Client left" }).where(eq(s.leads.id, employerId))
    const list = await listVacancies(db, TEST_ORG_ID)
    expect(list.find((v) => v.id === openA)).toMatchObject({ status: "closed", employerArchived: true })
    const page = await vacanciesPageData(db, TEST_ORG_ID)
    expect(page.vacancies.filter((v) => v.status === "open")).toHaveLength(0)
    const cand = await candidateRecruitment(db, TEST_ORG_ID, candidateId)
    expect(cand.openVacancies).toHaveLength(0)
    expect(cand.suggestions).toHaveLength(0)
    await expect(setVacancyStatus(db, TEST_ORG_ID, actor, { id: openB, status: "open" })).rejects.toThrow(/employer record/)
    // Put the stored row back to the cascaded state for the restore test.
    await db.update(s.vacancies).set({ status: "closed", closedDate: "2026-12-19" }).where(eq(s.vacancies.id, openA))
  })

  it("restore reopens exactly the vacancies the archive closed", async () => {
    await db.update(s.leads).set({ archivedAt: null, archiveReason: null }).where(eq(s.leads.id, employerId))
    const reopened = await reopenVacanciesOfEmployer(db, TEST_ORG_ID, actor, employerId, [openA, openB, "not-a-uuid"])
    expect(reopened.sort()).toEqual([openA, openB].sort())
    expect((await statusOf(openA)).status).toBe("open")
    expect((await statusOf(openA)).closedDate).toBeNull()
    expect((await statusOf(closedBefore)).status).toBe("closed")
    const view = await employerRecruitment(db, TEST_ORG_ID, employerId)
    expect(view.vacancies.filter((v) => v.status === "open")).toHaveLength(2)
  })

  it("a single vacancy can be closed and reopened without the editor", async () => {
    await setVacancyStatus(db, TEST_ORG_ID, actor, { id: openB, status: "closed" })
    expect((await statusOf(openB)).status).toBe("closed")
    expect((await statusOf(openB)).closedDate).not.toBeNull()
    await setVacancyStatus(db, TEST_ORG_ID, actor, { id: openB, status: "open" })
    expect((await statusOf(openB)).status).toBe("open")
    await expect(
      setVacancyStatus(db, TEST_ORG_ID, actor, { id: "00000000-0000-4000-8000-00000000abcd", status: "closed" }),
    ).rejects.toThrow(/could not be found/)
  })
})

describe("first save on a stale connection", () => {
  it("recognises dead-connection errors, including wrapped ones, and nothing else", () => {
    expect(isStaleConnectionError(Object.assign(new Error("x"), { code: "CONNECTION_CLOSED" }))).toBe(true)
    expect(isStaleConnectionError(new Error("x", { cause: { code: "ECONNRESET" } }))).toBe(true)
    expect(isStaleConnectionError(Object.assign(new Error("dup"), { code: "23505" }))).toBe(false)
    expect(isStaleConnectionError(null)).toBe(false)
  })
  it("retries once on a fresh connection, and never retries a real refusal", async () => {
    let calls = 0
    const ok = await withStaleConnectionRetry(async () => {
      calls++
      if (calls === 1) throw Object.assign(new Error("gone"), { code: "CONNECT_TIMEOUT" })
      return "saved"
    })
    expect(ok).toBe("saved")
    expect(calls).toBe(2)
    let refusals = 0
    await expect(
      withStaleConnectionRetry(async () => {
        refusals++
        throw Object.assign(new Error("rls"), { code: "42501" })
      }),
    ).rejects.toThrow("rls")
    expect(refusals).toBe(1)
  })
})
