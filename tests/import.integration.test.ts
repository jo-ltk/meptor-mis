/**
 * Integration tests against a real PostgreSQL engine (in-memory PGlite) with the real migrations.
 */
import { PGlite } from "@electric-sql/pglite"
import { and, eq, inArray } from "drizzle-orm"
import { drizzle } from "drizzle-orm/pglite"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { setDbForTests, type Db } from "@/db"
import { ensureDefaults, runMigrations } from "@/db/bootstrap"
import * as s from "@/db/schema"
import { commitBatch, ImportError, stageImport } from "@/lib/imports/service"
import { suggestMapping } from "@/lib/imports/fields"
import { loadEngine } from "@/lib/reporting/load"
import { dashboard, weekly } from "@/lib/reporting/reports"
import { sha256 } from "@/lib/storage"
import { withActiveOrganisationContext } from "@/lib/organisation-context"
import { recordMilestoneEvents } from "@/lib/lead-milestones-db"
import { ensureTestUserWithOrg, TEST_ORG_ID } from "./helpers/tenant-fixture"
import type { DataType } from "@/lib/domain"

let client: PGlite
let db: Db
const loggedQueries: string[] = []
const USER = "test-user"

beforeAll(async () => {
  client = new PGlite()
  db = drizzle({ client, schema: s, logger: { logQuery: (query) => loggedQueries.push(query) } }) as unknown as Db
  setDbForTests(db)
  await runMigrations(db, "pglite")
  await ensureDefaults(db)
  await ensureTestUserWithOrg(db, { id: USER, name: "Tester", email: "t@example.com", role: "manager" })
})
afterAll(async () => {
  setDbForTests(undefined)
  await client.close()
})

function csv(rows: (string | number | null)[][]) {
  return new TextEncoder().encode(
    rows.map((r) => r.map((c) => (c === null ? "" : `"${String(c).replace(/"/g, '""')}"`)).join(",")).join("\n"),
  )
}

async function stage(dataType: DataType, rows: (string | number | null)[][], reportingDate: string, name = "file.csv") {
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
const commit = (batchId: string, extra: Partial<Parameters<typeof commitBatch>[1]> = {}) =>
  commitBatch(db, { batchId, userId: USER, acknowledgeDuplicateFile: true, ...extra })

const H = ["external_id", "enquiry_date", "candidate_name", "phone", "email", "source", "current_stage", "cv_shared_date"]

describe("candidate import: staging, validation, duplicates, commit", () => {
  let firstBatch: string
  it("stages rows without touching business tables and classifies them", async () => {
    const res = await stage(
      "candidate",
      [
        H,
        ["C1", "01/11/2026", "Asha (TEST)", "9000000001", "a@example.com", "Google", "Contacted", null],
        ["C2", "02/11/2026", "Ravi (TEST)", "9000000002", "", "Facebook", "Interview", "03/11/2026"],
        ["C2", "02/11/2026", "Ravi again", "9000000099", "", "Facebook", "Interview", null],
        ["", "03/11/2026", "No Id (TEST)", "9000000003", "", "Website", "New Enquiry", null],
        ["", "04/11/2026", "Same phone (TEST)", "90000 00003", "", "Website", "New Enquiry", null],
        ["C5", "31/02/2026", "Bad date", "", "", "Google", "Contacted", null],
        ["C6", "05/11/2026", "Odd stage", "", "", "Google", "Waiting room", null],
      ],
      "2026-11-05",
    )
    firstBatch = res.batchId
    expect(res.counts).toMatchObject({ total: 7, new: 5, duplicate_in_file: 1, possible_duplicate: 1, invalid: 0 })
    expect(await db.select().from(s.leads)).toHaveLength(0)
    const issues = await db.select().from(s.importRowIssues).where(eq(s.importRowIssues.batchId, res.batchId))
    expect(issues.map((i) => i.code)).toEqual(
      expect.arrayContaining(["duplicate_in_file", "possible_duplicate", "invalid_date", "unknown_stage"]),
    )
  })

  it("commits valid rows in one transaction; invalid rows and undecided duplicates are not saved", async () => {
    const stats = await commit(firstBatch)
    expect(stats).toMatchObject({ inserted: 5, rejected: 1, skipped: 1 })
    const leads = await db.select().from(s.leads)
    expect(leads.map((l) => l.externalId ?? "(none)").sort()).toEqual(["(none)", "C1", "C2", "C5", "C6"])
    expect(leads.find((l) => l.externalId === "C2")?.platform).toBe("meta")
    const [b] = await db.select().from(s.importBatches).where(eq(s.importBatches.id, firstBatch))
    expect(b.status).toBe("committed")
  })

  it("is idempotent: a batch can be committed only once", async () => {
    await expect(commit(firstBatch)).rejects.toBeInstanceOf(ImportError)
    expect(await db.select().from(s.leads)).toHaveLength(5)
  })

  it("first import is a baseline; confirmed dates from the file are stored", async () => {
    const ev = await db.select().from(s.leadStageEvents)
    expect(ev.filter((e) => e.eventSource === "baseline")).toHaveLength(5)
    expect(ev.filter((e) => e.eventSource === "confirmed")).toHaveLength(1) // C2 cv_shared_date
  })

  it("re-importing the same data changes nothing and warns about the duplicate file", async () => {
    const rows = [H, ["C1", "01/11/2026", "Asha (TEST)", "9000000001", "a@example.com", "Google", "Contacted", null]]
    const a = await stage("candidate", rows, "2026-11-05", "same.csv")
    await commit(a.batchId)
    const b = await stage("candidate", rows, "2026-11-05", "same.csv")
    expect(b.duplicateOfBatchId).toBe(a.batchId)
    expect(b.counts).toMatchObject({ unchanged: 1, new: 0, update: 0 })
    await expect(commitBatch(db, { batchId: b.batchId, userId: USER })).rejects.toThrow(/imported before/i)
  })

  it("next week's export: updates are shown field by field and stage changes are recorded as observed", async () => {
    const res = await stage(
      "candidate",
      [
        H,
        ["C1", "01/11/2026", "Asha (TEST)", "9000000001", "a@example.com", "Google", "CV Shared", null],
        ["C7", "10/11/2026", "New lead (TEST)", "9000000007", "", "Meta", "Screening", null],
      ],
      "2026-11-12",
    )
    expect(res.counts).toMatchObject({ update: 1, new: 1 })
    const [row] = await db
      .select()
      .from(s.importRows)
      .where(and(eq(s.importRows.batchId, res.batchId), eq(s.importRows.externalId, "C1")))
    expect(row.changes).toEqual({ stage: { from: "Contacted", to: "CV Shared" } })
    await commit(res.batchId)
    const c1 = (await db.select().from(s.leads).where(eq(s.leads.externalId, "C1")))[0]
    const events = await db.select().from(s.leadStageEvents).where(eq(s.leadStageEvents.leadId, c1.id))
    const observed = events.find((e) => e.eventSource === "observed")!
    expect(observed).toMatchObject({ eventDate: "2026-11-12", observedFrom: "2026-11-05" })
    // C7 appeared after the previous import → its stage is observed, not baseline
    const c7 = (await db.select().from(s.leads).where(eq(s.leads.externalId, "C7")))[0]
    const e7 = await db.select().from(s.leadStageEvents).where(eq(s.leadStageEvents.leadId, c7.id))
    expect(e7.map((e) => e.eventSource)).toEqual(["observed"])
  })

  it("reports read the committed history: baseline stages are not counted, observed ones are", async () => {
    const m = await loadEngine(db, { today: "2026-11-20" })
    const w1 = weekly(m, { from: "2026-11-02", to: "2026-11-08" }).sections.find((x) => x.id === "candidate")!
    expect(w1.rows[0].total).toBe(3) // C2 (2 Nov), no-id (3 Nov) and C6 (5 Nov, unknown stage starts at New Enquiry); C1 enquired 1 Nov = previous week
    expect(w1.rows.find((r) => r.label === "Contacted")?.total).toBe(0) // baseline only
    expect(w1.rows.find((r) => r.label === "CV shared")?.total).toBe(1) // C2 confirmed date 03/11
    const w2 = weekly(m, { from: "2026-11-09", to: "2026-11-15" }).sections.find((x) => x.id === "candidate")!
    expect(w2.rows.find((r) => r.label === "CV shared")?.total).toBe(1) // C1 observed
    expect(w2.rows.find((r) => r.label === "Screening")?.total).toBe(2) // C7 observed + C1 (baseline Contacted → CV Shared passes Screening)
    const d = dashboard(m, { from: "2026-11-01", to: "2026-11-30" })
    expect(d.kpis.candidateEnquiries.value).toBe(5) // C5's impossible date became the upload day, outside November
  })

  it("an explicitly included possible duplicate is imported", async () => {
    const res = await stage(
      "candidate",
      [H, ["", "06/11/2026", "Maybe dup (TEST)", "9000000001", "", "Google", "New Enquiry", null]],
      "2026-11-12",
      "dup.csv",
    )
    expect(res.counts.possible_duplicate).toBe(1)
    const [r] = await db.select().from(s.importRows).where(eq(s.importRows.batchId, res.batchId))
    const stats = await commit(res.batchId, { includeRowIds: [r.id] })
    expect(stats.inserted).toBe(1)
  })

  it("updates can be declined", async () => {
    const res = await stage(
      "candidate",
      [H, ["C1", "01/11/2026", "Asha Renamed", "9000000001", "a@example.com", "Google", "CV Shared", null]],
      "2026-11-13",
      "decline.csv",
    )
    expect(res.counts.update).toBe(1)
    const stats = await commit(res.batchId, { applyUpdates: false })
    expect(stats).toMatchObject({ updated: 0, skipped: 1 })
    expect((await db.select().from(s.leads).where(eq(s.leads.externalId, "C1")))[0].name).toBe("Asha (TEST)")
  })

  it("a failed chunk stays incomplete and resumes safely after correction", async () => {
    const records = Array.from({ length: 100 }, (_, i) => [
      `C${20 + i}`,
      "06/11/2026",
      `Chunk ${i} (TEST)`,
      String(9000000020 + i),
      "",
      "Google",
      "Contacted",
      null,
    ])
    const res = await stage(
      "candidate",
      [H, ...records, ["C120", "06/11/2026", "Interrupted (TEST)", "9000000120", "", "Google", "Contacted", null]],
      "2026-11-13",
      "fail.csv",
    )
    // Corrupt row 101: the first bounded chunk commits while the next chunk fails.
    const rows = await db.select().from(s.importRows).where(eq(s.importRows.batchId, res.batchId))
    const second = rows.find((r) => r.externalId === "C120")!
    await db
      .update(s.importRows)
      .set({ normalized: { ...(second.normalized as object), enquiry_date: null } })
      .where(eq(s.importRows.id, second.id))
    await expect(commit(res.batchId)).rejects.toBeTruthy()
    expect(await db.select().from(s.leads).where(eq(s.leads.externalId, "C20"))).toHaveLength(1)
    expect(await db.select().from(s.leads).where(eq(s.leads.externalId, "C120"))).toHaveLength(0)
    const [b] = await db.select().from(s.importBatches).where(eq(s.importBatches.id, res.batchId))
    expect(b.status).toBe("committing")
    await db
      .update(s.importRows)
      .set({ normalized: { ...(second.normalized as object), enquiry_date: "2026-11-06" } })
      .where(eq(s.importRows.id, second.id))
    const resumed = await commit(res.batchId)
    expect(resumed.inserted).toBe(101)
    expect(
      await db
        .select()
        .from(s.leads)
        .where(inArray(s.leads.externalId, ["C20", "C119", "C120"])),
    ).toHaveLength(3)
    const [complete] = await db.select().from(s.importBatches).where(eq(s.importBatches.id, res.batchId))
    expect(complete.status).toBe("committed")
  })

  it("writes milestone events in one insert and replaces corrected dates", async () => {
    loggedQueries.length = 0
    const { leadId, touched } = await withActiveOrganisationContext(USER, TEST_ORG_ID, async (tx) => {
      const [lead] = await tx.select({ id: s.leads.id }).from(s.leads).where(eq(s.leads.externalId, "C2"))
      const touched = await recordMilestoneEvents(
        tx,
        lead.id,
        "candidate",
        { cv_shared_date: "2026-11-03" },
        { cv_shared_date: "2026-11-04", interview_date: "2026-11-05" },
      )
      return { leadId: lead.id, touched }
    })
    const stageEventWrites = loggedQueries.filter((query) => /(?:insert into|delete from) "lead_stage_events"/i.test(query))
    expect(touched.size).toBe(2)
    expect(stageEventWrites.filter((query) => /^insert into/i.test(query.trim()))).toHaveLength(1)
    expect(stageEventWrites.filter((query) => /^delete from/i.test(query.trim()))).toHaveLength(1)

    const events = await db.select().from(s.leadStageEvents).where(eq(s.leadStageEvents.leadId, leadId))
    expect(events.filter((event) => event.eventSource === "confirmed").map((event) => event.eventDate).sort()).toEqual(["2026-11-04", "2026-11-05"])
  })
})

describe("income and targets import", () => {
  const IH = [
    "external_id",
    "income_date",
    "income_type",
    "related_record_external_id",
    "status",
    "amount",
    "currency",
    "invoice_date",
    "paid_date",
    "paid_amount",
    "payment_reference",
  ]
  it("supports several payments per income record and counts collected by payment date", async () => {
    const res = await stage(
      "income",
      [
        IH,
        ["INC1", "01/11/2026", "Employer", "C1", "partly_paid", "10000", "INR", "02/11/2026", "05/11/2026", "4000", "R1"],
        ["INC1", "01/11/2026", "Employer", "C1", "partly_paid", "10000", "INR", "02/11/2026", "12/11/2026", "3000", "R2"],
        ["INC1", "01/11/2026", "Employer", "C1", "partly_paid", "10000", "INR", "02/11/2026", "12/11/2026", "3000", "R2"],
        ["INC2", "03/11/2026", "HR Service", "", "expected", "500", "AED", "", "", "", ""],
        ["INC3", "03/11/2026", "Candidate", "", "paid", "100", "XYZ", "", "", "", ""],
      ],
      "2026-11-15",
      "income.csv",
    )
    expect(res.counts).toMatchObject({ new: 3, duplicate_in_file: 1, invalid: 1 })
    await commit(res.batchId)
    expect(await db.select().from(s.incomePayments)).toHaveLength(2)
    const m = await loadEngine(db, { today: "2026-11-20" })
    expect(m.collected({ from: "2026-11-01", to: "2026-11-08" }, "employer", "INR")).toBe(4000)
    expect(m.collected({ from: "2026-11-01", to: "2026-11-30" }, null, "INR")).toBe(7000)
    expect(m.collected({ from: "2026-11-01", to: "2026-11-30" }, null, "AED")).toBe(0)
    expect(m.outstanding("2026-11-30", null, "INR")).toBe(3000)
    const entry = (await db.select().from(s.incomeEntries).where(eq(s.incomeEntries.externalId, "INC1")))[0]
    expect(entry.relatedLeadId).not.toBeNull()
    // Re-import with the same payments → nothing new.
    const again = await stage(
      "income",
      [IH, ["INC1", "01/11/2026", "Employer", "C1", "partly_paid", "10000", "INR", "02/11/2026", "05/11/2026", "4000", "R1"]],
      "2026-11-16",
      "income2.csv",
    )
    expect(again.counts.unchanged).toBe(1)
  })
  it("never converts currencies: changing the currency of an existing record is rejected", async () => {
    const res = await stage(
      "income",
      [IH, ["INC2", "03/11/2026", "HR Service", "", "expected", "500", "INR", "", "", "", ""]],
      "2026-11-16",
      "cur.csv",
    )
    expect(res.counts.invalid).toBe(1)
  })
  it("targets upsert by period, type and currency", async () => {
    const TH = ["period_type", "period_start", "income_type", "target_amount", "currency"]
    const a = await stage("targets", [TH, ["month", "15/11/2026", "employer", "20000", "INR"]], "2026-11-16", "t1.csv")
    await commit(a.batchId)
    const b = await stage("targets", [TH, ["month", "01/11/2026", "employer", "25000", "INR"]], "2026-11-16", "t2.csv")
    expect(b.counts.update).toBe(1)
    await commit(b.batchId)
    const t = await db.select().from(s.targets)
    expect(t).toHaveLength(1)
    expect(Number(t[0].targetAmount)).toBe(25000)
    const m = await loadEngine(db, { today: "2026-11-20" })
    expect(m.target({ from: "2026-11-01", to: "2026-11-30" }, "employer", "INR")).toBe(25000)
  })
})

describe("configuration", () => {
  it("default stages match the Frappe pipeline (no stage removed or merged)", async () => {
    const st = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "employer"))
    expect(
      st
        .filter((x) => x.rank)
        .sort((a, b) => a.rank! - b.rank!)
        .map((x) => x.label),
    ).toEqual([
      "New Enquiry",
      "Contacted",
      "Requirement Received",
      "Fee Discussion",
      "Payment Model Agreed",
      "Proposal Sent",
      "Agreement Signed",
      "Recruitment Active",
      "Placement",
      "Joining Confirmed",
    ])
    const cand = await db.select().from(s.stageDefinitions).where(eq(s.stageDefinitions.leadType, "candidate"))
    expect(cand.filter((x) => x.rank)).toHaveLength(9)
  })
  it("ensureDefaults is idempotent and keeps admin edits", async () => {
    await db
      .update(s.stageDefinitions)
      .set({ label: "Called" })
      .where(and(eq(s.stageDefinitions.leadType, "candidate"), eq(s.stageDefinitions.key, "contacted")))
    await ensureDefaults(db)
    const [c] = await db
      .select()
      .from(s.stageDefinitions)
      .where(and(eq(s.stageDefinitions.leadType, "candidate"), eq(s.stageDefinitions.key, "contacted")))
    expect(c.label).toBe("Called")
  })
})

describe("Business Development storage invariants", () => {
  it("accepts the Employee role and enforces payment references per company", async () => {
    await db.insert(s.user).values({ id: "bd-employee", name: "Employee", email: "bd-employee@example.com", role: "employee" })
    const [company] = await db
      .insert(s.bdCompanies)
      .values({ organisationId: TEST_ORG_ID, name: "DEMO Northwind (DEMO)", createdBy: USER })
      .returning()
    const [otherCompany] = await db
      .insert(s.bdCompanies)
      .values({ organisationId: TEST_ORG_ID, name: "DEMO Southwind (DEMO)", createdBy: USER })
      .returning()
    const payment = {
      organisationId: TEST_ORG_ID,
      paymentDate: "2026-11-01",
      amountMinor: 10000,
      currency: "INR",
      reference: "DEMO-REF-1",
      idempotencyKey: "demo-key-1",
      recordedBy: USER,
    }
    await db.insert(s.bdPayments).values({ ...payment, companyId: company.id })
    await expect(db.insert(s.bdPayments).values({ ...payment, idempotencyKey: "demo-key-2", companyId: company.id })).rejects.toThrow()
    await expect(
      db.insert(s.bdPayments).values({ ...payment, idempotencyKey: "demo-key-3", companyId: otherCompany.id }),
    ).resolves.toBeDefined()
  })
})

describe("import double submission", () => {
  it("double submission: re-checking the same file supersedes the older staged batch; a committed file cannot be committed again unacknowledged", async () => {
    const rows = [H, ["DBL1", "05/06/2025", "Double (TEST)", "9000000555", "", "Google", "Contacted", null]]
    const first = await stage("candidate", rows, "2025-06-06", "double.csv")
    const second = await stage("candidate", rows, "2025-06-06", "double.csv")
    const [old] = await db.select().from(s.importBatches).where(eq(s.importBatches.id, first.batchId))
    expect(old.status).toBe("cancelled")
    await expect(commit(first.batchId)).rejects.toBeInstanceOf(ImportError)
    await commit(second.batchId)
    const third = await stage("candidate", rows, "2025-06-06", "double.csv")
    await expect(commit(third.batchId, { acknowledgeDuplicateFile: false })).rejects.toThrow(/imported before/)
    const leads = await db.select().from(s.leads).where(eq(s.leads.externalId, "DBL1"))
    expect(leads).toHaveLength(1)
  })
})

describe("QA50 regressions: import duplicate, phone and name rules", () => {
  it("B1: a row with a NEW CRM ID but the phone/e-mail of an existing candidate is a possible duplicate, not silently imported", async () => {
    const base = await stage(
      "candidate",
      [H, ["QA-B1-1", "01/11/2026", "Base Person (TEST)", "+44 7700 900111", "b1@example.com", "Google", "Contacted", null]],
      "2026-11-10",
      "b1-base.csv",
    )
    await commit(base.batchId)
    const res = await stage(
      "candidate",
      [
        H,
        ["QA-B1-2", "02/11/2026", "Same phone new ID (TEST)", "07700 900111", "", "Google", "Contacted", null],
        ["QA-B1-3", "02/11/2026", "Same email new ID (TEST)", "", "B1@Example.com", "Google", "Contacted", null],
        ["QA-B1-4", "02/11/2026", "Row twin A (TEST)", "9811122233", "", "Google", "Contacted", null],
        ["QA-B1-5", "02/11/2026", "Row twin B (TEST)", "+91 98111 22233", "", "Google", "Contacted", null],
      ],
      "2026-11-11",
      "b1-dupes.csv",
    )
    expect(res.counts).toMatchObject({ total: 4, new: 1, possible_duplicate: 3 })
    await commit(res.batchId)
    const saved = await db
      .select({ externalId: s.leads.externalId })
      .from(s.leads)
      .where(inArray(s.leads.externalId, ["QA-B1-2", "QA-B1-3", "QA-B1-4", "QA-B1-5"]))
    expect(saved.map((x) => x.externalId)).toEqual(["QA-B1-4"])
  })

  it("B5: free text in the phone column is warned about and left empty; matching ignores country code and formatting", async () => {
    const res = await stage(
      "candidate",
      [
        H,
        ["QA-B5-1", "03/11/2026", "Bad Phone (TEST)", "call me maybe", "b5@example.com", "Google", "Contacted", null],
        ["QA-B5-2", "03/11/2026", "Run together (TEST)", "98111222339811122234", "b5b@example.com", "Google", "Contacted", null],
      ],
      "2026-11-12",
      "b5.csv",
    )
    expect(res.counts).toMatchObject({ total: 2, new: 2, invalid: 0 })
    const issues = await db.select().from(s.importRowIssues).where(eq(s.importRowIssues.batchId, res.batchId))
    expect(issues.filter((i) => i.code === "invalid_phone")).toHaveLength(2)
    await commit(res.batchId)
    const rows = await db
      .select({ phone: s.leads.phone })
      .from(s.leads)
      .where(inArray(s.leads.externalId, ["QA-B5-1", "QA-B5-2"]))
    expect(rows).toEqual([{ phone: null }, { phone: null }])
  })

  it("B6: a name longer than the 180-character form limit is rejected with a clear message", async () => {
    const res = await stage(
      "candidate",
      [H, ["QA-B6-1", "03/11/2026", "N".repeat(181), "", "b6@example.com", "Google", "Contacted", null]],
      "2026-11-13",
      "b6.csv",
    )
    expect(res.counts).toMatchObject({ total: 1, invalid: 1 })
    const issues = await db.select().from(s.importRowIssues).where(eq(s.importRowIssues.batchId, res.batchId))
    expect(issues.find((i) => i.code === "name_too_long")?.message).toMatch(/maximum is 180/)
  })
})
