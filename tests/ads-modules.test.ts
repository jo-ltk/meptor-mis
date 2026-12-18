/**
 * Meta Ads and Google Ads modules: same functionality, completely separate data. Real migrations (in-memory PGlite).
 * Covers the platform-scoped engine (counts, conversions, follow-ups, stages), the import platform guard, the
 * income-section scoping, and that Other stays its own category.
 */
import { PGlite } from "@electric-sql/pglite"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { suggestMapping } from "@/lib/imports/fields"
import { commitBatch, stageImport } from "@/lib/imports/service"
import { eq } from "drizzle-orm"
import type { DataType, Platform } from "@/lib/domain"
import { funnel, incomeSummary } from "@/lib/reporting/reports"
import { employerPerformance, hrServiceStatus } from "@/lib/reporting/client"
import { loadEngine } from "@/lib/reporting/load"
import { sha256 } from "@/lib/storage"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"

let client: PGlite
let db: Db
const USER = "mgr"
const RANGE = { from: "2026-11-01", to: "2026-11-30" }

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: USER, name: "Manager", email: "mgr@example.com", role: "manager" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

const csv = (rows: (string | number | null)[][]) =>
  new TextEncoder().encode(rows.map((r) => r.map((c) => (c === null ? "" : `"${String(c).replace(/"/g, '""')}"`)).join(",")).join("\n"))
async function stage(dataType: DataType, rows: (string | number | null)[][], name: string, platformScope: Platform | null = null) {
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
    reportingDate: "2026-11-30",
    userId: USER,
    platformScope,
  })
}
async function rowIssues(batchId: string) {
  const rows = await db.select().from(s.importRows).where(eq(s.importRows.batchId, batchId))
  const issues = await db.select().from(s.importRowIssues).where(eq(s.importRowIssues.batchId, batchId))
  return rows.map((r) => ({ id: r.externalId, status: r.status, issues: issues.filter((i) => i.rowId === r.id) }))
}

const CAND = ["external_id", "enquiry_date", "candidate_name", "source", "current_stage", "stage_date"]
const EMP = ["external_id", "enquiry_date", "employer_name", "source", "current_stage"]
const HR = ["external_id", "enquiry_date", "employer_name", "source", "current_stage", "service_type", "follow_up_date"]

describe("platform-scoped imports", () => {
  it("refuses rows of another platform and keeps the rest", async () => {
    const meta = await stage(
      "candidate",
      [
        CAND,
        ["M1", "02/11/2026", "Asha", "Meta Ads", "Contacted", "10/11/2026"],
        ["G1", "02/11/2026", "Bala", "Google Ads", "Contacted", "10/11/2026"],
        ["O1", "03/11/2026", "Chitra", "Website", "Contacted", "10/11/2026"],
      ],
      "meta.csv",
      "meta",
    )
    const found = await rowIssues(meta.batchId)
    expect(found.find((r) => r.id === "M1")!.issues.some((i) => i.code === "wrong_platform")).toBe(false)
    for (const id of ["G1", "O1"])
      expect(
        found.find((r) => r.id === id)!.issues.some((i) => i.code === "wrong_platform" && i.severity === "error"),
        id,
      ).toBe(true)
    expect(meta.counts.invalid).toBe(2)
  })

  it("an unscoped import (the normal Excel Imports page) still accepts every source", async () => {
    const all = await stage(
      "candidate",
      [
        CAND,
        ["M2", "02/11/2026", "Dev", "Meta Ads", "Contacted", "10/11/2026"],
        ["G2", "02/11/2026", "Esha", "Google Ads", "Contacted", "10/11/2026"],
        ["O2", "03/11/2026", "Fahad", "Referral", "Contacted", "10/11/2026"],
      ],
      "all.csv",
    )
    expect(all.counts.invalid).toBe(0)
  })
})

describe("scoped engine", () => {
  beforeAll(async () => {
    // A mixed month: candidates, employers and HR services from Meta, Google and Other sources, some converted.
    const cand = await stage(
      "candidate",
      [
        CAND,
        ["C-M1", "03/11/2026", "Meta One", "Meta Ads", "Joined", "10/11/2026"],
        ["C-M2", "04/11/2026", "Meta Two", "Facebook", "Contacted", "10/11/2026"],
        ["C-G1", "03/11/2026", "Google One", "Google Ads", "Contacted", "10/11/2026"],
        ["C-O1", "05/11/2026", "Other One", "Walk-in", "Joined", "10/11/2026"],
      ],
      "cand.csv",
    )
    await commitBatch(db, { batchId: cand.batchId, userId: USER, acknowledgeDuplicateFile: true })
    const emp = await stage(
      "employer",
      [
        EMP,
        ["E-M1", "03/11/2026", "Meta Co", "Meta Ads", "New Enquiry"],
        ["E-G1", "03/11/2026", "Google Co", "Google Ads", "New Enquiry"],
        ["E-G2", "04/11/2026", "Google Two", "Google Ads", "New Enquiry"],
      ],
      "emp.csv",
    )
    await commitBatch(db, { batchId: emp.batchId, userId: USER, acknowledgeDuplicateFile: true })
    const hr = await stage(
      "hr_service",
      [
        HR,
        ["H-M1", "03/11/2026", "Meta HR", "Meta Ads", "New Enquiry", "Payroll", "01/10/2026"],
        ["H-G1", "03/11/2026", "Google HR", "Google Ads", "New Enquiry", "Payroll", "01/10/2026"],
      ],
      "hr.csv",
    )
    await commitBatch(db, { batchId: hr.batchId, userId: USER, acknowledgeDuplicateFile: true })
  })

  it("each module holds only its own leads", async () => {
    const meta = await loadEngine(db, { today: "2026-12-01", platform: "meta" })
    const google = await loadEngine(db, { today: "2026-12-01", platform: "google" })
    const all = await loadEngine(db, { today: "2026-12-01" })
    expect(new Set(meta.leads.map((l) => l.platform))).toEqual(new Set(["meta"]))
    expect(new Set(google.leads.map((l) => l.platform))).toEqual(new Set(["google"]))
    expect(meta.leads.length + google.leads.length).toBeLessThan(all.leads.length) // Other is in neither module
    expect(all.leads.some((l) => l.platform === "other")).toBe(true)
    const ids = (e: typeof meta) => new Set(e.leads.map((l) => l.id))
    for (const id of ids(meta)) expect(ids(google).has(id)).toBe(false)
  })

  it("counts, conversion and stages are computed per platform and never combine", async () => {
    const meta = await loadEngine(db, { today: "2026-12-01", platform: "meta" })
    const google = await loadEngine(db, { today: "2026-12-01", platform: "google" })
    const fm = funnel(meta, RANGE, "candidate", { platform: "meta" })
    const fg = funnel(google, RANGE, "candidate", { platform: "google" })
    expect(fm.enquiries.total).toBe(2)
    expect(fg.enquiries.total).toBe(1)
    expect(fm.enquiries.google + fm.enquiries.other).toBe(0)
    expect(fg.enquiries.meta + fg.enquiries.other).toBe(0)
    const won = meta.wonStage("candidate")!
    expect(meta.reached(RANGE, won).length).toBe(1) // Meta One joined; the Other lead that joined is not counted
    expect(google.reached(RANGE, google.wonStage("candidate")!).length).toBe(0)
    expect(employerPerformance(meta, RANGE).enquiries).toBe(1)
    expect(employerPerformance(google, RANGE).enquiries).toBe(2)
    expect(hrServiceStatus(meta, RANGE).enquiries).toBe(1)
    expect(hrServiceStatus(google, RANGE).enquiries).toBe(1)
  })

  it("follow-ups are scoped too", async () => {
    const meta = await loadEngine(db, { today: "2026-12-01", platform: "meta" })
    expect(meta.followUpsOverdue(RANGE, { type: "hr_service" }).map((l) => l.externalId)).toEqual(["H-M1"])
  })

  it("scoped engines carry no income or targets", async () => {
    const meta = await loadEngine(db, { today: "2026-12-01", platform: "meta" })
    expect(meta.income).toHaveLength(0)
    expect(meta.targets).toHaveLength(0)
  })
})

describe("Income Generation sections", () => {
  it("Recruitment Income and HR Service Income never include each other's money", async () => {
    const inc = await stage(
      "income",
      [
        ["external_id", "income_type", "status", "amount", "currency", "income_date", "paid_date", "paid_amount"],
        ["I-C", "candidate", "paid", 1000, "INR", "03/11/2026", "05/11/2026", 1000],
        ["I-E", "employer", "paid", 5000, "INR", "03/11/2026", "06/11/2026", 5000],
        ["I-H", "hr_service", "paid", 20000, "INR", "03/11/2026", "07/11/2026", 20000],
      ],
      "income.csv",
    )
    expect(inc.counts.invalid).toBe(0)
    await commitBatch(db, { batchId: inc.batchId, userId: USER, acknowledgeDuplicateFile: true })
    const m = await loadEngine(db, { today: "2026-12-01" })
    const total = incomeSummary(m, RANGE).byCurrency.find((c) => c.currency === "INR")!
    const rec = incomeSummary(m, RANGE, ["candidate", "employer"]).byCurrency.find((c) => c.currency === "INR")!
    const hr = incomeSummary(m, RANGE, ["hr_service"]).byCurrency.find((c) => c.currency === "INR")!
    expect(total.collected).toBe(26000)
    expect(rec.collected).toBe(6000)
    expect(hr.collected).toBe(20000)
    expect(rec.byType.map((t) => t.type)).toEqual(["candidate", "employer"])
    expect(hr.byType.map((t) => t.type)).toEqual(["hr_service"])
    expect(rec.collected + hr.collected).toBe(total.collected)
  })
})
