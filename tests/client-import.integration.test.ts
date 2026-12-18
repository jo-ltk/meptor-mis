/**
 * Client MIS fields through the real migrations (in-memory PGlite): HR-service status fields, income consultant,
 * target reasons and consultant budgets, imported, stored and reported.
 */
import { PGlite } from "@electric-sql/pglite"
import { eq } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import type { DataType } from "@/lib/domain"
import { suggestMapping, templateColumns } from "@/lib/imports/fields"
import { commitBatch, stageImport } from "@/lib/imports/service"
import { clientDashboard, hrServiceStatus, targetProgress } from "@/lib/reporting/client"
import { loadConsultantBudgets, loadEngine } from "@/lib/reporting/load"
import { sha256 } from "@/lib/storage"
import { ensureTestOrganisation, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const USER = "mgr"
const PRIYA = "consultant-priya"

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await db.insert(s.user).values([
    { id: USER, name: "Manager", email: "mgr@example.com", role: "manager" },
    { id: PRIYA, name: "Priya Consultant", email: "priya@example.com", role: "employee" },
  ])
  await ensureTestOrganisation(db, [
    { userId: USER, role: "manager" },
    { userId: PRIYA, role: "employee" },
  ])
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

const csv = (rows: (string | number | null)[][]) =>
  new TextEncoder().encode(rows.map((r) => r.map((c) => (c === null ? "" : `"${String(c).replace(/"/g, '""')}"`)).join(",")).join("\n"))
async function stage(dataType: DataType, rows: (string | number | null)[][], reportingDate: string, name: string) {
  const buffer = csv(rows)
  return stageImport(db, {
    organisationId: TEST_ORG_ID,
    dataType,
    filename: name,
    storageKey: "imports/2026/11/00000000-0000-0000-0000-000000000000.csv",
    buffer,
    fileHash: sha256(buffer),
    sheetName: "CSV",
    columnMap: suggestMapping(dataType, rows[0] as string[]),
    dateFormat: "DMY",
    defaultCurrency: null,
    reportingDate,
    userId: USER,
  })
}
/** Staged rows of a batch with their issues (what the review screen shows). */
async function review(batchId: string) {
  const rows = await db.select().from(s.importRows).where(eq(s.importRows.batchId, batchId))
  const issues = await db.select().from(s.importRowIssues).where(eq(s.importRowIssues.batchId, batchId))
  return rows.map((r) => ({ ...r, issues: issues.filter((i) => i.rowId === r.id) }))
}
const commit = (batchId: string) => commitBatch(db, { batchId, userId: USER, acknowledgeDuplicateFile: true })

describe("templates carry every approved client field", () => {
  it("HR services: status fields, remarks and dates; income: consultant; targets: reason and suggestion", () => {
    expect(templateColumns("hr_service")).toEqual(
      expect.arrayContaining([
        "employer_name",
        "location",
        "service_type",
        "consultation_status",
        "commercial_details",
        "proposal_agreement_status",
        "follow_up_status",
        "conversion_status",
        "notes",
        "enquiry_date",
        "follow_up_date",
      ]),
    )
    expect(templateColumns("income")).toContain("consultant_email")
    expect(templateColumns("targets")).toEqual(expect.arrayContaining(["shortfall_reason", "improvement_suggestion"]))
    expect(templateColumns("employer")).toEqual(
      expect.arrayContaining([
        "positions_required",
        "fee_discussion",
        "payment_model",
        "proposal_date",
        "agreement_date",
        "recruitment_status",
        "placement_status",
      ]),
    )
  })
  it("matches common client column names", () => {
    const m = suggestMapping("hr_service", [
      "Company",
      "Type of HR Service needed",
      "Consultation status",
      "Commercial details",
      "Proposal/Agreement status",
      "Follow up status",
      "Remarks",
      "Date",
    ])
    expect(m).toMatchObject({
      employer_name: "Company",
      service_type: "Type of HR Service needed",
      consultation_status: "Consultation status",
      commercial_details: "Commercial details",
      proposal_agreement_status: "Proposal/Agreement status",
      follow_up_status: "Follow up status",
      notes: "Remarks",
      enquiry_date: "Date",
    })
  })
})

describe("HR service import with structured statuses", () => {
  const H = [
    "external_id",
    "enquiry_date",
    "employer_name",
    "location",
    "source",
    "service_type",
    "current_stage",
    "consultation_status",
    "commercial_details",
    "proposal_agreement_status",
    "follow_up_status",
    "conversion_status",
    "follow_up_date",
    "notes",
  ]
  it("stores the status fields, rejects nothing silently and warns on unknown values", async () => {
    const res = await stage(
      "hr_service",
      [
        H,
        [
          "H1",
          "03/11/2026",
          "Acme Ltd",
          "Dubai",
          "Google Ads",
          "Payroll Management",
          "Consultation",
          "Completed",
          "AED 5,000 per month",
          "Proposal sent",
          "Pending",
          "Pending",
          "20/11/2026",
          "Wants quarterly review",
        ],
        [
          "H2",
          "04/11/2026",
          "Beta LLC",
          "Pune",
          "Meta Ads",
          "HR Compliance",
          "Converted",
          "scheduled",
          "Retainer",
          "Agreement signed",
          "Completed",
          "Converted",
          "",
          "",
        ],
        ["H3", "05/11/2026", "Gamma", "", "Facebook", "", "New Enquiry", "Whenever", "", "", "", "", "", ""],
      ],
      "2026-11-30",
      "hr.csv",
    )
    expect(res.counts.invalid).toBe(0)
    const h3 = (await review(res.batchId)).find((r) => r.externalId === "H3")!
    expect(h3.issues.some((i) => i.field === "consultation_status" && i.code === "invalid_option")).toBe(true)
    await commit(res.batchId)
    const rows = await db
      .select({ l: s.leads, hr: s.hrServiceLeads })
      .from(s.leads)
      .innerJoin(s.hrServiceLeads, eq(s.hrServiceLeads.leadId, s.leads.id))
    const h1 = rows.find((r) => r.l.externalId === "H1")!
    expect(h1.hr).toMatchObject({
      consultationStatus: "Completed",
      commercialDetails: "AED 5,000 per month",
      proposalAgreementStatus: "Proposal sent",
      followUpStatus: "Pending",
      conversionStatus: "Pending",
      followUpDate: "2026-11-20",
    })
    expect(h1.l.notes).toBe("Wants quarterly review")
    const h2 = rows.find((r) => r.l.externalId === "H2")!
    expect(h2.hr.consultationStatus).toBe("Scheduled") // case-insensitive match to the vocabulary
    expect(rows.find((r) => r.l.externalId === "H3")!.hr.consultationStatus).toBeNull()
  })

  it("re-importing with a changed status updates the same record and shows the change", async () => {
    const res = await stage(
      "hr_service",
      [
        H,
        [
          "H1",
          "03/11/2026",
          "Acme Ltd",
          "Dubai",
          "Google Ads",
          "Payroll Management",
          "Consultation",
          "Completed",
          "AED 5,000 per month",
          "Agreement signed",
          "Completed",
          "Converted",
          "20/11/2026",
          "Wants quarterly review",
        ],
      ],
      "2026-12-01",
      "hr2.csv",
    )
    const row = (await review(res.batchId))[0]
    expect(row.status).toBe("update")
    expect(Object.keys(row.changes ?? {}).sort()).toEqual(["conversion_status", "follow_up_status", "proposal_agreement_status"])
    await commit(res.batchId)
    expect(
      (
        await db
          .select()
          .from(s.hrServiceLeads)
          .innerJoin(s.leads, eq(s.leads.id, s.hrServiceLeads.leadId))
          .where(eq(s.leads.externalId, "H1"))
      )[0].hr_service_leads.proposalAgreementStatus,
    ).toBe("Agreement signed")
  })

  it("reports read the new status fields", async () => {
    const m = await loadEngine(db, { today: "2026-12-05" })
    const status = hrServiceStatus(m, { from: "2026-11-01", to: "2026-11-30" })
    expect(status.enquiries).toBe(3)
    expect(status.proposalAgreement.find((x) => x.label === "Agreement signed")?.count).toBe(2)
    expect(status.followUpStatus.find((x) => x.label === "Completed")?.count).toBe(2)
  })
})

describe("income with an assigned consultant, targets with reasons", () => {
  const IH = [
    "external_id",
    "income_date",
    "income_type",
    "status",
    "amount",
    "currency",
    "paid_date",
    "paid_amount",
    "payment_reference",
    "consultant_email",
  ]
  it("assigns income to a real user by e-mail and refuses unknown consultants", async () => {
    const res = await stage(
      "income",
      [
        IH,
        ["HI1", "10/11/2026", "hr_service", "partly_paid", "5000", "INR", "20/11/2026", "1500", "R1", "Priya@Example.com"],
        ["HI2", "11/11/2026", "hr_service", "expected", "900", "INR", "", "", "", "ghost@example.com"],
      ],
      "2026-11-30",
      "inc.csv",
    )
    const staged = await review(res.batchId)
    expect(staged.find((r) => r.externalId === "HI2")!.status).toBe("invalid")
    expect(staged.find((r) => r.externalId === "HI2")!.issues.some((i) => i.code === "unknown_consultant")).toBe(true)
    await commit(res.batchId)
    const [entry] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, "HI1"))
    expect(entry.consultantId).toBe(PRIYA)
    expect(await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, "HI2"))).toHaveLength(0)
  })

  it("a consultant can only be assigned to HR service income (same rule as the manual form)", async () => {
    const res = await stage(
      "income",
      [IH, ["CI1", "10/11/2026", "candidate", "expected", "900", "INR", "", "", "", "priya@example.com"]],
      "2026-11-30",
      "cand-inc.csv",
    )
    const row = (await review(res.batchId))[0]
    expect(row.status).toBe("invalid")
    expect(row.issues.some((i) => i.code === "consultant_not_hr_service")).toBe(true)
  })

  it("target reasons and suggestions are imported, preserved when a later file omits them, and reported", async () => {
    const TH = ["period_type", "period_start", "income_type", "target_amount", "currency", "shortfall_reason", "improvement_suggestion"]
    const a = await stage(
      "targets",
      [TH, ["month", "01/11/2026", "hr_service", "4000", "INR", "Two proposals slipped", "Follow up weekly"]],
      "2026-11-30",
      "t1.csv",
    )
    await commit(a.batchId)
    const b = await stage(
      "targets",
      [
        ["period_type", "period_start", "income_type", "target_amount", "currency"],
        ["month", "01/11/2026", "hr_service", "4500", "INR"],
      ],
      "2026-12-01",
      "t2.csv",
    )
    await commit(b.batchId)
    const [t] = await db.select().from(s.targets)
    expect(t).toMatchObject({ targetAmount: 4500, shortfallReason: "Two proposals slipped", improvementSuggestion: "Follow up weekly" })
    const m = await loadEngine(db, { today: "2026-12-05" })
    const row = targetProgress(m, { from: "2026-11-01", to: "2026-11-30" })[0]
    expect(row).toMatchObject({
      target: 4500,
      collected: 1500,
      shortfall: 3000,
      reason: "Two proposals slipped",
      suggestion: "Follow up weekly",
      closed: true,
    })
    const d = clientDashboard(m, { from: "2026-11-01", to: "2026-11-30" })
    expect(d.money[0].hr.collected).toBe(1500)
  })
})

describe("consultant budgets", () => {
  it("one row per consultant, month and currency; budget optional; non-negative; cascades with the user", async () => {
    await db.insert(s.consultantBudgets).values({
      organisationId: TEST_ORG_ID,
      consultantId: PRIYA,
      periodStart: "2026-11-01",
      currency: "INR",
      budgetAmount: 3000,
      feedback: "Needs templates",
      improvementSuggestions: "Standard proposal pack",
      updatedBy: USER,
    })
    await db
      .insert(s.consultantBudgets)
      .values({ organisationId: TEST_ORG_ID, consultantId: USER, periodStart: "2026-11-01", currency: "INR", feedback: "No budget yet" })
    await expect(
      db
        .insert(s.consultantBudgets)
        .values({ organisationId: TEST_ORG_ID, consultantId: PRIYA, periodStart: "2026-11-01", currency: "INR", budgetAmount: 1 }),
    ).rejects.toThrow()
    await expect(
      db
        .insert(s.consultantBudgets)
        .values({ organisationId: TEST_ORG_ID, consultantId: PRIYA, periodStart: "2026-12-01", currency: "INR", budgetAmount: -5 }),
    ).rejects.toThrow()
    const loaded = await loadConsultantBudgets(db)
    expect(loaded.find((b) => b.consultantId === PRIYA)).toMatchObject({
      consultantName: "Priya Consultant",
      budget: 3000,
      feedback: "Needs templates",
    })
    expect(loaded.find((b) => b.consultantId === USER)!.budget).toBeNull()
    await db.delete(s.user).where(eq(s.user.id, PRIYA))
    expect((await loadConsultantBudgets(db)).some((b) => b.consultantId === PRIYA)).toBe(false)
    // income keeps its record when the consultant account goes away
    const [entry] = await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, "HI1"))
    expect(entry.consultantId).toBeNull()
    expect(Number(entry.amount)).toBe(5000)
  })
})
