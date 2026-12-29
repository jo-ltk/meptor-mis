/**
 * Vacancies + CV submissions service on in-memory PostgreSQL (PGlite, all migrations applied).
 * RLS itself needs the restricted runtime role (tests/pg); here we assert the policies exist and
 * that the service layer refuses cross-organisation links even for a privileged connection.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { eq } from "drizzle-orm"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import {
  candidateChoices,
  candidateRecruitment,
  createSubmission,
  employerRecruitment,
  saveVacancy,
  updateSubmission,
  vacanciesPageData,
} from "@/lib/recruitment/service"
import { DEFAULT_STAGES } from "@/lib/config/defaults"
import { today } from "@/lib/dates"
import { interviewsWaiting } from "@/lib/recruitment/interviews"
import { stageQuestion } from "@/lib/recruitment/lead-view"
import { ensureTestOrganisation, ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const actor = { id: "rec-admin", email: "rec-admin@example.com" }
const OTHER_ORG = "00000000-0000-0000-0000-000000000002"
let candidateId = ""
let employerId = ""
let otherEmployerId = ""
let vacancyId = ""

async function makeLead(organisationId: string, leadType: string, name: string, patch: Partial<typeof s.leads.$inferInsert> = {}) {
  const [stage] = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, leadType)).limit(1)
  const [row] = await db
    .insert(s.leads)
    .values({ organisationId, leadType, name, enquiryDate: "2026-12-01", stageId: stage.id, ...patch })
    .returning()
  return row.id
}

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: actor.id, name: "Rec Admin", email: actor.email, role: "admin" })
  await ensureTestOrganisation(db, [], { id: OTHER_ORG, name: "Other Org", slug: "other-org" })
  candidateId = await makeLead(TEST_ORG_ID, "candidate", "Anu Nurse", {
    jobRole: "Staff Nurse",
    location: "Kochi",
    extra: { Skills: "ICU ventilator" },
  })
  employerId = await makeLead(TEST_ORG_ID, "employer", "City Hospital", { location: "Kochi", positionsRequired: 4 })
  otherEmployerId = await makeLead(OTHER_ORG, "employer", "Other Hospital")
})

afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

describe("vacancies and CV submissions", () => {
  it("creates a vacancy and suggests it to a matching candidate", async () => {
    const v = await saveVacancy(db, TEST_ORG_ID, actor, {
      employerLeadId: employerId,
      title: "Staff Nurse",
      positions: 3,
      location: "Kochi",
      status: "open",
      requirements: "ICU experience",
      openedDate: "2026-12-02",
    })
    vacancyId = v.id
    expect(v.organisationId).toBe(TEST_ORG_ID)
    const view = await candidateRecruitment(db, TEST_ORG_ID, candidateId)
    expect(view.suggestions[0]).toMatchObject({ vacancyId, title: "Staff Nurse", employerName: "City Hospital" })
    expect(view.suggestions[0].score).toBeGreaterThan(50)
    expect(view.openVacancies).toHaveLength(1)
  })

  it("refuses vacancies and submissions that link another organisation's lead", async () => {
    await expect(
      saveVacancy(db, TEST_ORG_ID, actor, { employerLeadId: otherEmployerId, title: "Nurse", positions: 1, openedDate: "2026-12-02" }),
    ).rejects.toThrow(/employer record could not be found/)
    await expect(
      createSubmission(db, TEST_ORG_ID, actor, { candidateLeadId: candidateId, employerLeadId: otherEmployerId, sharedDate: "2026-12-03" }),
    ).rejects.toThrow(/employer record could not be found/)
    // A candidate cannot be the employer of their own submission.
    await expect(
      createSubmission(db, TEST_ORG_ID, actor, { candidateLeadId: candidateId, employerLeadId: candidateId, sharedDate: "2026-12-03" }),
    ).rejects.toThrow(/employer record could not be found/)
  })

  it("records CV sharing for a vacancy, then interview stage and outcome updates", async () => {
    const sub = await createSubmission(db, TEST_ORG_ID, actor, { candidateLeadId: candidateId, vacancyId, sharedDate: "2026-12-03" })
    expect(sub.employerLeadId).toBe(employerId) // derived from the vacancy
    expect(sub.outcome).toBe("pending")
    const updated = await updateSubmission(db, TEST_ORG_ID, actor, {
      id: sub.id,
      interviewStage: "interviewed",
      interviewDate: "2026-12-08",
      outcome: "shortlisted",
      notes: "Panel liked her",
    })
    expect(updated).toMatchObject({ interviewStage: "interviewed", outcome: "shortlisted", interviewDate: "2026-12-08" })
    const toJoined = { id: sub.id, interviewStage: "final_round", interviewDate: "2026-12-08", confirmed: true }
    await expect(updateSubmission(db, TEST_ORG_ID, actor, { ...toJoined, outcome: "joined" })).rejects.toThrow(/after Selected/)
    await updateSubmission(db, TEST_ORG_ID, actor, { ...toJoined, outcome: "selected" })
    const joined = await updateSubmission(db, TEST_ORG_ID, actor, {
      id: sub.id,
      interviewStage: "final_round",
      outcome: "joined",
      interviewDate: "2026-12-08",
      confirmed: true,
    })
    expect(joined.outcome).toBe("joined")

    // Duplicate sharing to the same vacancy is refused, not double-recorded.
    await expect(
      createSubmission(db, TEST_ORG_ID, actor, { candidateLeadId: candidateId, vacancyId, sharedDate: "2026-12-04" }),
    ).rejects.toThrow(/already shared/)

    // Already submitted: no longer suggested, and the employer sees the CV.
    const view = await candidateRecruitment(db, TEST_ORG_ID, candidateId)
    expect(view.suggestions).toHaveLength(0)
    expect(view.submissions[0]).toMatchObject({ employerName: "City Hospital", vacancyTitle: "Staff Nurse", outcome: "joined" })
    const employerView = await employerRecruitment(db, TEST_ORG_ID, employerId)
    expect(employerView.vacancies).toHaveLength(1)
    expect(employerView.submissions[0]).toMatchObject({ candidateName: "Anu Nurse", outcome: "joined" })
    const page = await vacanciesPageData(db, TEST_ORG_ID)
    expect(page.vacancies[0].submissions).toHaveLength(1)
    const choices = await candidateChoices(db, TEST_ORG_ID, { employerLeadId: employerId, vacancyId, search: "" })
    expect(choices.candidates.map((c) => c.id)).not.toContain(candidateId)
  })

  it("a candidate joins on the day it is recorded, not on the day of the interview", async () => {
    const stages = await db
      .insert(s.stageDefinitions)
      .values(
        DEFAULT_STAGES.candidate
          .filter((x) => x.category === "open" || x.key === "joined")
          .map((x, i) => ({
            organisationId: TEST_ORG_ID,
            leadType: "candidate",
            key: x.key,
            label: x.label,
            category: x.category,
            dateField: x.dateField,
            rank: i + 1,
          })),
      )
      .returning()
    const id = await makeLead(TEST_ORG_ID, "candidate", "Joins Today", { stageId: stages.find((x) => x.rank === 1)!.id })
    const share = await createSubmission(db, TEST_ORG_ID, actor, { candidateLeadId: id, vacancyId, sharedDate: "2026-12-03" })
    const interview = { id: share.id, interviewStage: "interview_scheduled", interviewDate: "2026-12-08" }
    await updateSubmission(db, TEST_ORG_ID, actor, { ...interview, outcome: "pending" })
    await updateSubmission(db, TEST_ORG_ID, actor, { ...interview, outcome: "selected" })
    await updateSubmission(db, TEST_ORG_ID, actor, { ...interview, outcome: "joined" })
    const { lead } = await candidateRecruitment(db, TEST_ORG_ID, id)
    expect(lead).toMatchObject({
      stage: "Joined",
      milestoneDates: { cv_shared_date: "2026-12-03", interview_date: "2026-12-08", joining_date: today() },
    })
  })

  it("My day asks for one person's interviews and vacancies only", async () => {
    expect((await vacanciesPageData(db, TEST_ORG_ID, { view: "all", owner: "Nobody Atall" })).total).toBe(0)
    expect((await interviewsWaiting(db, TEST_ORG_ID, today(), "2100-01-01", 5, "Nobody Atall")).total).toBe(0)
    const [vacancy] = await db.select().from(s.vacancies).where(eq(s.vacancies.organisationId, TEST_ORG_ID))
    await db.update(s.leads).set({ assignedTo: " Asha Rao " }).where(eq(s.leads.id, vacancy.employerLeadId))
    expect((await vacanciesPageData(db, TEST_ORG_ID, { view: "all", owner: "asha rao" })).total).toBeGreaterThan(0)
  })

  it("closing a vacancy stamps the closed date and removes it from suggestions", async () => {
    const v = await saveVacancy(db, TEST_ORG_ID, actor, {
      id: vacancyId,
      employerLeadId: employerId,
      title: "Staff Nurse",
      positions: 3,
      location: "Kochi",
      status: "closed",
      requirements: "ICU experience",
      openedDate: "2026-12-02",
      closedDate: "2026-12-15",
    })
    expect(v).toMatchObject({ status: "closed", closedDate: "2026-12-15" })
    const view = await candidateRecruitment(db, TEST_ORG_ID, candidateId)
    expect(view.openVacancies).toHaveLength(0)
  })

  it("audits every write", async () => {
    const rows = await db.select().from(s.auditLogs).where(eq(s.auditLogs.organisationId, TEST_ORG_ID))
    const actions = rows.map((r) => r.action)
    expect(actions).toContain("vacancy.create")
    expect(actions).toContain("vacancy.update")
    expect(actions).toContain("candidate_submission.create")
    expect(actions).toContain("candidate_submission.update")
  })

  it("migrations 0052 and 0066 keep both tables org-scoped, with tenant and recruiter RLS policies", async () => {
    const policies = (await client.query(
      "SELECT tablename, policyname FROM pg_policies WHERE tablename IN ('vacancies','candidate_submissions') ORDER BY tablename, policyname",
    )) as { rows: { tablename: string; policyname: string }[] }
    expect(policies.rows.map((r) => r.policyname)).toEqual([
      "candidate_submissions_delete",
      "candidate_submissions_insert",
      "candidate_submissions_recruiter_insert",
      "candidate_submissions_recruiter_select",
      "candidate_submissions_recruiter_update",
      "candidate_submissions_select",
      "candidate_submissions_tenant_isolation",
      "candidate_submissions_update",
      "vacancies_delete",
      "vacancies_insert",
      "vacancies_recruiter_insert",
      "vacancies_recruiter_select",
      "vacancies_recruiter_update",
      "vacancies_select",
      "vacancies_tenant_isolation",
      "vacancies_update",
    ])
    const cols = (await client.query(
      "SELECT table_name, is_nullable FROM information_schema.columns WHERE column_name = 'organisation_id' AND table_name IN ('vacancies','candidate_submissions') ORDER BY table_name",
    )) as { rows: { table_name: string; is_nullable: string }[] }
    expect(cols.rows).toEqual([
      { table_name: "candidate_submissions", is_nullable: "NO" },
      { table_name: "vacancies", is_nullable: "NO" },
    ])
  })
})

describe("stage saves that end or win a record ask first", () => {
  const stage = (id: number, label: string, category: string) => ({ id, label, category, rank: null })
  const from = stage(1, "Contacted", "open")

  it.each([
    ["candidate", "Joined", "won"],
    ["candidate", "Rejected", "lost"],
    ["candidate", "Lost", "lost"],
    ["candidate", "Not Interested", "lost"],
    ["employer", "Joining Confirmed", "won"],
    ["employer", "Lost", "lost"],
    ["hr_service", "Converted", "won"],
    ["hr_service", "Not Converted", "lost"],
  ] as const)("%s to %s", (type, label, category) => {
    expect(stageQuestion(type, "Anu", from, stage(2, label, category))?.confirmLabel).toBe(`Move to ${label}`)
  })

  it.each([
    ["Screening", "open"],
    ["On Hold", "on_hold"],
  ])("%s saves at once", (label, category) => {
    expect(stageQuestion("candidate", "Anu", from, stage(2, label, category as "open"))).toBeNull()
  })
})
